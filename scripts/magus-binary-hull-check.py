"""Mutate private copies of the collected binary-search evidence; never modify or rerun a scientific job."""
import argparse
import json
from pathlib import Path
import shutil
import sys
import tempfile

from ase.io import read,write
import yaml

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.tools.magus_binary_hull import observe


def check(evidence,output):
    bundle=json.loads(evidence.read_bytes());r=bundle['ended'];reference=r['output_validation']['binary_hull'];source=Path(r['directory'])/'results';out={}
    for case in ('baseline','wrong-distance','wrong-sign','wrong-composition','missing-best-call','wrong-best-history','wrong-pressure'):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            for name in [*reference['files'],'config.yaml',reference['template'],'formula-pool.txt']:
                dst=root/name;dst.parent.mkdir(exist_ok=True,parents=True);shutil.copyfile(source/name,dst)
            cfg=yaml.safe_load((root/'config.yaml').read_bytes());log=root/'binary-fitness.jsonl';calls=[json.loads(l) for l in log.read_bytes().splitlines()]
            if case in ('wrong-distance','wrong-sign','wrong-composition','missing-best-call'):
                row=calls[0]['rows'][0]
                if case=='wrong-distance':row['ehull']+=.015;row['fitness']=-row['ehull']
                elif case=='wrong-sign':row['fitness']+=1
                elif case=='wrong-composition':row['counts']=row['counts'][::-1] if row['counts'][0]!=row['counts'][1] else [4,0]
                else:calls=[c for c in calls if not(c['generation']==1 and c['best'])]
                log.write_text(''.join(json.dumps(c)+'\n' for c in calls))
            if case=='wrong-best-history':
                best=root/'results/best.traj';frames=read(best,':');write(best,frames[1:])
            if case=='wrong-pressure':cfg['MainCalculator']['pressure']+=1
            try:report=observe(root,cfg,len(reference['generations']))
            except ValueError as exc:
                assert case!='baseline';out[case]={'rejected':True,'reason':str(exc)}
            else:
                assert case=='baseline',case
                # The protocol serializes coordinate tuples as JSON arrays.
                normalized=json.loads(json.dumps(report,allow_nan=False));assert normalized==reference,[k for k in reference if normalized.get(k)!=reference[k]]
                out[case]={'unchanged_report':True}
    output.mkdir(exist_ok=False);(output/'report.json').write_text(json.dumps({'source_run':r['id'],'checks':out},indent=2));print(json.dumps(out,indent=2))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('evidence',type=Path);p.add_argument('output',type=Path);o=p.parse_args();check(o.evidence,o.output)
