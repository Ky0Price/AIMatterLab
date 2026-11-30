"""False-pass controls for native TBLite outputs and finite-difference checks on an actual input."""
import argparse,json,shutil,subprocess,sys
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np
from ase.io import read,write
import yaml
from runpy import run_path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.tools import magus_adapter as magus,magus_tblite as tb


def check(o):
    r=json.loads((o.evidence/'relax-GFN2-xTB-50-run.json').read_bytes());root=Path(r['directory'])/'results';cfg=yaml.safe_load((root/'config.yaml').read_bytes());assert tb.observe(root,cfg,r['parameters'])==r['output_validation']['tblite'];bad={};o.output.mkdir(exist_ok=False)
    for case in ('wrong_optimizer_frame','terminal_force_changed','failed_single_point_with_inherited_labels','unbound_template_path','runtime_changed'):
        with TemporaryDirectory(prefix='aimlab-tblite-check-') as d:
            w=Path(d);shutil.copytree(root/'inputFold',w/'inputFold');shutil.copyfile(root/'config.yaml',w/'config.yaml');shutil.copyfile(root/'structures.traj',w/'structures.traj')
            try:
                if case=='runtime_changed':
                    changed={**r,'magus_runtime':{**r['magus_runtime'],'tblite':{**r['magus_runtime']['tblite'],'version':'stale'}}};magus.verify_runtime(changed)
                elif case=='unbound_template_path':
                    p=w/'inputFold/TB/tblite.yaml';p.write_text('directory: /other/work\n');tb.template(p)
                elif case=='failed_single_point_with_inherited_labels':
                    p=w/'inputFold/TB/tblite.yaml';p.write_text('method: unknown-method\n');proc=subprocess.run([sys.executable,'-I','-B',str(Path(tb.__file__).resolve()),'calculate','structures.traj','-i','config.yaml','--mode','scf'],cwd=w,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,timeout=25);assert proc.returncode!=0 and not (w/'out.traj').exists(),proc.stdout;bad[case]={'code':proc.returncode,'last_diagnostic':proc.stderr.strip().splitlines()[-1]};continue
                else:
                    shutil.copytree(root/'calcFold',w/'calcFold');shutil.copyfile(root/'out.traj',w/'out.traj')
                    if case=='wrong_optimizer_frame':shutil.copyfile(w/'calcFold/TB/frame-0000.traj',w/'calcFold/TB/frame-0001.traj')
                    else:
                        frames=read(w/'out.traj',':');frames[0].info['forces']=np.ones((3,3));write(w/'out.traj',frames)
                    tb.observe(w,cfg,r['parameters'])
            except (ValueError,KeyError) as ex:bad[case]=str(ex)
            else:raise AssertionError('Unexpected success: '+case)
    point=run_path(str(Path(__file__).with_name('magus-tblite-smoke.py')))['point'];a=read(root/'structures.traj',index=0);_,forces,stress=point(a,'GFN2-xTB');delta=1e-4;energies=[];strained=[]
    for sign in (-1,1):
        b=a.copy();b.positions[1,0]+=sign*delta;energies.append(point(b,'GFN2-xTB')[0]);b=a.copy();cell=b.cell.array.copy();cell[:,0]*=1+sign*delta;b.set_cell(cell,scale_atoms=True);strained.append(point(b,'GFN2-xTB')[0]);
    fx=-(energies[1]-energies[0])/(2*delta);sxx=(strained[1]-strained[0])/(2*delta*a.get_volume());assert abs(fx-forces[1,0])<1e-4 and abs(sxx-stress[0])<1e-6
    data={'run_id':r['id'],'rejected':bad,'displacement_A':delta,'normal_strain':delta,'force_x_eV_A':float(forces[1,0]),'finite_difference_force_x_eV_A':fx,'stress_xx_eV_A3':float(stress[0]),'finite_difference_stress_xx_eV_A3':sxx};(o.output/'report.json').write_text(json.dumps(data,indent=2));print(data)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('evidence',type=Path);p.add_argument('output',type=Path);check(p.parse_args())
