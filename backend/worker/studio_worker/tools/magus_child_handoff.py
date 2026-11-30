"""Return one completed scheduler allocation to MAGUS without following compute-owned links."""
from contextlib import contextmanager, ExitStack
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat

from .magus_search_chunks import CHUNK, REQUEST, REPLY, sha


@contextmanager
def _directory(path):
    # A compute process owns the receiving directory tree. Never resolve a pathname and
    # subsequently reopen that pathname for a write. Anchor every component with openat.
    path = Path(path)
    if not path.is_absolute() or '..' in path.parts:
        raise ValueError('Absolute job directory required')
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY
    with ExitStack() as descriptors:
        fd = os.open('/',flags); descriptors.callback(os.close,fd)
        for part in path.parts[1:]:
            fd = os.open(part,flags,dir_fd=fd); descriptors.callback(os.close,fd)
        yield fd


def _read(fd, name, limit):
    with os.fdopen(os.open(name,os.O_RDONLY|os.O_NONBLOCK|os.O_NOFOLLOW,dir_fd=fd),'rb') as stream:
        st = os.fstat(stream.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_size > limit:
            raise ValueError('Unexpected generation artifact: ' + name)
        data = stream.read(limit+1)
        after = os.fstat(stream.fileno())
        if (len(data) != st.st_size or len(data) > limit or st.st_mtime_ns != after.st_mtime_ns or st.st_ctime_ns != after.st_ctime_ns):
            raise ValueError('Generation artifact changed during read: ' + name)
        return data


def _publish(fd, name, data):
    # Readers must never see partial frames. A service restart may find some of the completed
    # files already published. Reuse identical bytes, never truncate or replace existing ones.
    temp = '.studio-' + secrets.token_hex(16)
    with os.fdopen(os.open(temp, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600,dir_fd=fd),'wb') as stream:
        try:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
            try:
                os.link(temp,name,src_dir_fd=fd,dst_dir_fd=fd,follow_symlinks=False)
            except FileExistsError:
                if _read(fd,name,len(data))!=data:
                    raise ValueError('Refusing to replace an existing generation artifact: '+name)
        finally:
            os.unlink(temp,dir_fd=fd)


def deliver(parent, child):
    """Both arguments must come from the same owning Worker store; never accept client records."""
    binding=child['bound_invocation']['owner'];rel=binding['chunk']
    if (not CHUNK.fullmatch(rel) or binding.get('kind')!='magus-generation-child' or
            binding.get('parent')!=parent['id'] or binding.get('parent_job')!=parent.get('job_id') or
            any(parent[k]!=child[k] for k in ('cluster_id','project_id','engine')) or
            child['id']==parent['id'] or child['job_id']==parent.get('job_id') or
            parent.get('status') not in ('queued','running') or parent.get('cancel_requested') or
            not re.fullmatch(r'[0-9]+',str(child['job_id'])) or child.get('status')!='succeeded' or
            (child.get('execution_check') or {}).get('status')!='passed' or
            child.get('exit')!={'nonce':child['nonce'],'exit_code':0}):
        raise ValueError('The original parent and completed generation child are not confirmed')
    with _directory(Path(child['remote_directory'])/'simulation') as source, _directory(Path(parent['remote_directory'])/'simulation'/rel) as dest:
        frozen=next(a['sha256'] for a in child['snapshots'] if a['name']==REQUEST)
        original=_read(dest,REQUEST,8192);spec=json.loads(original)
        if sha(original)!=frozen or spec.get('parent')!=parent['id'] or spec.get('chunk')!=rel:
            raise ValueError('Parent generation request differs from the frozen child snapshot')
        for fd in (source,dest):
            try:os.stat('ERROR',dir_fd=fd,follow_symlinks=False)
            except FileNotFoundError:pass
            else:raise ValueError('Generation worker has an ERROR marker')
        data={name:_read(source,name,n) for name,n in (('summary.json',8192),('DONE',0),('raw.traj',32*1024*1024))}
        summary=json.loads(data['summary.json'])
        if (not data['raw.traj'] or summary.get('status')!='success' or summary.get('errors')!=[] or
                any(summary.get(k)!=spec['number'] for k in ('requested','generated','written'))):
            raise ValueError('Native generation summary or trajectory is incomplete')
        hashes={name:hashlib.sha256(content).hexdigest() for name,content in data.items()}
        reply={'parent':parent['id'],'child':child['id'],'chunk':rel,'job_id':child['job_id'],'request_sha256':frozen,'status':'succeeded','sha256':hashes}
        for name in ('raw.traj','summary.json','DONE'):
            _publish(dest,name,data[name])
        # Only publish the completion envelope after every file is present and durably linked.
        os.fsync(dest);_publish(dest,REPLY,json.dumps(reply,sort_keys=True,allow_nan=False).encode());os.fsync(dest)
        return reply
