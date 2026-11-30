"""Independently check native MAGUS analysis against saved labels and native exports."""
import json,shutil,hashlib
from pathlib import Path
import numpy as np
from ase.io import read


def stage(source,target):
    files={}
    for name in ('good','raw1','raw2'):
        p=target/(name+'.traj');shutil.copyfile(source/p.name,p);files['results/'+p.name]=str(p)
    return files


def compare(folder,files,report,n,exports):
    from xml.etree import ElementTree as ET
    sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
    for v in report['inputs'].values():assert sha(files[v['name']])==v['sha256']
    assert set(report['inputs'])=={'good',*['raw'+str(i) for i in range(1,n+1)]}
    best=read(files['results/good.traj'],':');i=int(np.argmin([a.info['energy'] for a in best]));assert report['best']['frame_index']==i and report['best']['energy']==best[i].info['energy'] and report['best']['origin']==best[i].info['origin']
    assert len(report['rows'])==n and report['native_printed_rows']==list(range(1,n+1));native=(folder/'generation-native.txt').read_text();assert 'AllBest E = ' in native
    for row in report['rows']:
        atoms=read(files[f"results/raw{row['generation']}.traj"],':');v=[a.info['enthalpy'] for a in atoms];assert len(atoms)==row['frames'];np.testing.assert_array_equal([row[k] for k in ('mean','min','max')],np.round([np.mean(v),np.min(v),np.max(v)],3))
    assert set(report['outputs'])==({'generation-native.txt','generation-statistics.svg','generation-statistics.xlsx'} if exports else {'generation-native.txt'})
    for name,value in report['outputs'].items():assert value['sha256']==sha(folder/name)
    if exports:
        import openpyxl
        book=openpyxl.load_workbook(folder/'generation-statistics.xlsx',read_only=True,data_only=True)
        try:sheet=list(book['Sheet1'].values)
        finally:book.close()
        assert sheet[0][1:4]==('Mean','Min','Max') and len(sheet)==n+1
        for idx,row in enumerate(report['rows'],1):np.testing.assert_array_equal(sheet[idx][:4],[idx,row['mean'],row['min'],row['max']])
        for idx in range(1,n+1):
            groups={}
            for a in read(files[f'results/raw{idx}.traj'],':'):
                origin=a.info['origin'];op=origin if 'rand' in origin else origin.replace('Mutation','').replace('Pairing','').lower()
                groups.setdefault(op,[]).append(a.info['enthalpy'] if 'rand' in origin else np.nan if 'seed' in origin else a.info['enthalpy']-a.info['parentE'])
            for op,values in groups.items():
                x=np.array(values);observed=sheet[idx][sheet[0].index(op)]
                if np.isfinite(x).any():assert np.isclose(observed,round(np.nanmean(x),3))
                else:assert observed is None
        assert 'random' in sheet[0] and ET.parse(folder/'generation-statistics.svg').getroot().tag=='{http://www.w3.org/2000/svg}svg'
    return {'best_energy':best[i].info['energy'],'raw_frames':[r['frames'] for r in report['rows']],'exported':sorted(report['outputs'])}
