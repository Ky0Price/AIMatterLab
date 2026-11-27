"""Reviewed starting points for the existing resource-private onboarding mechanism."""
from pathlib import Path

from studio_worker.tools.resource_tool_manifest import file_receipt


def recipes(workfile):
    entry = Path(__file__).with_name('magus_queue.py').resolve()
    source = {'kind':'installed','executable':str(entry),'sha256':file_receipt(entry)['sha256']}
    gen = 'symbols: [Al]\nformula: [1]\nmin_n_atoms: 4\nmax_n_atoms: 4\nspacegroup: [1]\nvolRatio: 3\ndRatio: 0.6\n'
    calc = 'MainCalculator: {calculator: emt, jobPrefix: EMT, mode: serial, maxStep: 2, relaxLattice: false}\n'
    seed = 'symbols: [Li]\nformula: [1]\nmin_n_atoms: 20\nmax_n_atoms: 64\ndistanceMatrix: [[1.0]]\nOffspringCreator: {guestperiod: {ratios: [[3,2],[3,4]]}}\n'
    fixtures={'structures':{'path':str(workfile/'Al.traj')},'host-guest-seed':{'path':str(workfile/'Li.vasp')},
              'template-EMT-emt':{'text':'{}\n'}, 'log':{'text':"ModuleNotFoundError: No module named 'torch'\n"}}
    ports={'config':('config.yaml','yaml'), 'structures':('structures.traj','ase-traj'),'host-guest-seed':('seed.vasp','ase-readable'),
           'template-EMT-emt':('inputFold/EMT/emt.yaml','yaml'), 'log':('log.txt','text')}
    def mapped(pairs): return {k:{'filename':n,'format':f} for k,(n,f) in pairs.items()}
    rows=[('generate',[],{'number':3},['{param:number}','1'],gen,{'structures':('gen.traj','ase-traj')}),
          ('generate-seed',['host-guest-seed'],{},['1'],seed,{'structures':('gen.traj','ase-traj')}),
          ('calculate',['structures','template-EMT-emt'],{'mode':'scf'},['{param:mode}'], 'symbols: [Al]\nformula: [4]\n'+calc,{'calculated':('out.traj','ase-traj')}),
          ('search',['template-EMT-emt'],{},[],gen+'initSize: 4\npopSize: 4\nnumGen: 1\nsaveGood: 1\n'+calc,{'results':('search-results.json','magus-search-results'),'log':ports['log']}),
          ('validate',[],{},['generate'],gen,{'report':('report.json','json')}),('doctor',[],{},[],None,{'report':('report.json','json')}),
          ('explain-error',['log'],{},[],None,{'report':('report.json','json')})]
    result=[]
    for function, other, params, argv, config, outputs in rows:
        inputs={key:fixtures[key] for key in other}
        if config is not None: inputs['config']={'text':config}
        outputs={**outputs,'receipt':('magus-receipt.json','json')}
        result.append({'id':'magus-'+function,'name':'MAGUS '+function+' · CPU','version':'eff10ec6','source':source,
            'interpreter':'python','support_files':['magus_cpu_input.py','magus_cpu_output.py'],'argv':[function,*argv],
            'inputs':mapped({k:ports[k] for k in inputs}), 'outputs':mapped(outputs), 'parameters':params,
            'test':{'inputs':inputs,'max_seconds':90,'resources':{'cpus':1,'gpus':0,'memory_mb':512},
                    'outputs':{'receipt':{'json_keys':['function','source_commit','native_exit_code','status'],'contains':'"status": "passed"'}}}})
    return result
