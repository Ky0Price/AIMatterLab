"""Independent central difference using pw.x directly and the frozen displaced-frame PW input."""
import argparse,hashlib,json,os,shutil,subprocess as sp
from pathlib import Path
from ase.io import read
from ase.units import Ry
p=argparse.ArgumentParser();p.add_argument('root',type=Path);p.add_argument('output',type=Path);p.add_argument('--pw',type=Path,required=True);o=p.parse_args();o.output.mkdir(parents=True,exist_ok=False);report=json.loads((o.root/'qe-scf.json').read_bytes());assert hashlib.sha256(o.pw.read_bytes()).hexdigest()==report['program_sha256'];w=o.root/'calcFold'/report['stage'];text=(w/'input.001').read_text();before,coords=text.split('ATOMIC_POSITIONS (crystal)\n');a=read(o.root/'out.traj',1);h=.001;energies=[]
# Use Cartesian coordinates and retain the same order as the fixed native input.
for sign in (-1,1):
 d=o.output/('minus' if sign<0 else 'plus');d.mkdir();b=a.copy();b.positions[1,0]+=sign*h;lines=''.join(s+' '+' '.join('%.12f'%x for x in pos)+'\n' for s,pos in zip(b.get_chemical_symbols(),b.positions));(d/'pw.in').write_text(before+'ATOMIC_POSITIONS (angstrom)\n'+lines)
 for row in report['potentials']:shutil.copyfile(w/row['name'],d/row['name'])
 with (d/'pw.out').open('w') as stdout,(d/'pw.err').open('w') as err:sp.run([o.pw,'-in','pw.in'],cwd=d,env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1'},stdout=stdout,stderr=err,check=True,timeout=60)
 out=(d/'pw.out').read_text();assert 'JOB DONE.' in out and 'convergence has been achieved' in out;energies.append(float(next(l for l in out.splitlines() if l.lstrip().startswith('!    total energy')).split()[4])*Ry)
force=-(energies[1]-energies[0])/(2*h);native=float(a.info['forces'][1][0]);result={'displaced_atom_zero_based':1,'axis':'x','step_A':h,'energies_eV':energies,'central_difference_eV_A':force,'native_eV_A':native,'difference_eV_A':abs(force-native),'pw_sha256':report['program_sha256']};(o.output/'report.json').write_text(json.dumps(result,indent=2));print(result);assert abs(force-native)<0.005
