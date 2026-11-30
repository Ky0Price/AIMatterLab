"""Data-only project input contracts for native file-driven calculators."""
import math
import re

DEEPMD = ('dp','dp-noselect')
NAMES = ('siesta','gulp','mtp-noselect','castep','confine',*DEEPMD)
ARCHIVE = 'external-native-files.zip'
HELPERS = ('magus_external_cards.py','magus_external_card_runs.py')
STAGE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}')
NUMBER = re.compile(r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][-+]?\d+)?')


def stage_files(name,files):
    if name not in NAMES:raise ValueError('Unknown file-driven calculator')
    grouped={}
    for path in files:
        parts=path.split('/')
        if len(parts)!=3 or parts[0]!='inputFold' or not STAGE.fullmatch(parts[1]):raise ValueError('Bind data files in one named native stage')
        grouped.setdefault(parts[1],set()).add(parts[2])
    if len(grouped)!=1:raise ValueError('Bind exactly one native calculator stage')
    stage,names=next(iter(grouped.items()))
    if name in DEEPMD and names!={'model.yaml'}:raise ValueError('Bind the model ID and fingerprint, not an executable graph or model path')
    if name=='confine' and names!={'INCAR'}:raise ValueError('Bind only the project INCAR; PAW files belong to the registered confined VASP installation')
    if name=='castep' and (not {'settings.param','castep_keywords.json'}<names or any(not re.fullmatch(r'[A-Z][a-z]?_[A-Za-z0-9_-]{1,48}\.(?:usp|recpot|UPF)',n) for n in names-{'settings.param','castep_keywords.json'})):raise ValueError('Bind a CASTEP parameter card, ASE keyword dictionary and named project pseudopotentials')
    if name=='mtp-noselect' and names!={'pot.mtp','mlip.ini'}:raise ValueError('Bind a fitted MTP and its no-selection MLIP settings')
    if name=='gulp' and names!={'gpot','goption.relax'}:raise ValueError('The pinned GULP plugin reads gpot and the first line of goption.relax in both modes')
    if name=='siesta' and ('preset.fdf' not in names or len(names)<2 or any(not re.fullmatch(r'[A-Z][a-z]?\.psf',n) for n in names-{'preset.fdf'})):raise ValueError('Bind preset.fdf and one named Element.psf per declared element')
    return stage,names


def settings(name,mode,c,files,symbols,pressure):
    stage,names=stage_files(name,files)
    if c['jobPrefix']!=stage:raise ValueError('Input directory and native jobPrefix must agree')
    common={'calculator','mode','jobPrefix','pressure'}
    if name in DEEPMD:
        if __package__:from .magus_deepmd import controls
        else:from magus_deepmd import controls
        return controls(name,mode,c)
    if name=='confine':
        if __package__:from .magus_confine import settings as confined
        else:from magus_confine import settings as confined
        return confined(c,symbols)
    if name=='castep':
        if __package__:from .magus_castep import settings as castep_settings
        else:from magus_castep import settings as castep_settings
        return castep_settings(c,names,symbols)
    if name=='mtp-noselect':
        controls={'force_tolerance':.05,'stress_tolerance':1.,'min_dist':.5} if mode=='relax' else {}
        if set(c)-common-set(controls):raise ValueError('Use fixed MTP controls; training, selection and command overrides are not part of this operation')
        for k in controls:
            v=c.get(k,controls[k]);controls[k]=v
            if type(v) not in (int,float) or not math.isfinite(v) or v<=0:raise ValueError('Use a finite positive MLIP control: '+k)
        return {'model':f'inputFold/{stage}/pot.mtp','program_key':'mlp','controls':controls}
    if name=='siesta':
        if set(c)-common-{'append_fdf','xc','atomic_coord_format'} or c.get('append_fdf')!='preset.fdf' or c.get('atomic_coord_format','xyz')!='xyz' or pressure!=0:raise ValueError('Use the reviewed SIESTA FDF, Cartesian coordinates and zero pressure: native enthalpy omits PV')
        if names!={'preset.fdf',*(s+'.psf' for s in symbols)}:raise ValueError('SIESTA pseudopotentials must match the declared elements')
        xc=c.get('xc','LDA')
        if not isinstance(xc,str) or not re.fullmatch('[A-Za-z][A-Za-z0-9-]{0,39}',xc):raise ValueError('Select a named ASE/SIESTA exchange-correlation functional')
        return {'xc':xc,'pseudopotentials':{s:f'inputFold/{stage}/{s}.psf' for s in symbols}}
    if set(c)-common-{'use_spg_init'} or c.get('use_spg_init',False) is not False:raise ValueError('This measured-force route uses explicit core atoms, without space-group expansion or shell sites')
    return {}


def card(path):
    with path.open('rb') as f:data=f.read(128*1024+1)
    if path.resolve()!=path or len(data)>128*1024:raise ValueError('Oversized or linked native input card')
    text=data.decode('ascii')
    if any(ord(c)<32 and c not in '\r\n\t' for c in text):raise ValueError('Native input requires plain text data')
    return text


def numeric(s):return bool(NUMBER.fullmatch(s)) and math.isfinite(float(s.lower().replace('d','e')))


def fdf(text,mode):
    # Only directives not already emitted by the ASE writer. FDF uses the first occurrence.
    real={'DM.Tolerance','DM.MixingWeight'};integer={'MaxSCFIterations','DM.NumberPulay','MD.NumCGsteps'}
    units={'MD.MaxForceTol':('eV/Ang','Ry/Bohr'),'MD.MaxCGDispl':('Ang','Bohr'),'ElectronicTemperature':('K','eV','Ry')}
    keys={k.lower():k for k in real|integer|set(units)|{'MD.TypeOfRun','MD.VariableCell'}};seen={}
    for row in text.splitlines():
        words=row.partition('#')[0].split()
        if not words:continue
        k=keys.get(words[0].lower());v=words[1:]
        if not k or k in seen:raise ValueError('Unknown or repeated SIESTA FDF directive: '+words[0])
        ok=(k in real and len(v)==1 and numeric(v[0]) or k in integer and len(v)==1 and v[0].isascii() and v[0].isdigit() or k in units and len(v)==2 and numeric(v[0]) and v[1] in units[k] or k=='MD.TypeOfRun' and v==['CG'] or k=='MD.VariableCell' and len(v)==1 and v[0].lower() in ('false','f','.false.'))
        if not ok:raise ValueError('Invalid FDF value or unit for '+k)
        seen[k]=' '.join(v)
    steps=int(seen.get('MD.NumCGsteps',0))
    if mode=='scf' and steps!=0 or mode=='relax' and (steps<1 or seen.get('MD.TypeOfRun')!='CG'):raise ValueError('Set zero CG steps for SCF or explicit CG and positive steps for fixed-cell relaxation')
    return seen


def gulp_options(text,mode):
    lines=text.splitlines();words=lines[0].split() if lines else []
    allowed={'nosymmetry','nosym','conp','conv','gradients','single','opti','conjugate','bfgs','rfo'}
    if mode not in ('scf','relax') or not words or any(w not in allowed for w in words) or len(set(words))!=len(words) or any(row.strip() for row in lines[1:]):raise ValueError('Bind one native GULP keyword line')
    if ('opti' in words)!=(mode=='relax') or mode=='scf' and ('gradients' not in words or set(words)&{'rfo','conjugate','bfgs'}) or mode=='relax' and 'single' in words or {'conp','conv'}<=set(words):raise ValueError('The effective GULP option line does not match the selected single point or relaxation')
    return words


def gpot(text,symbols):
    symbols=set(symbols);species=set();pairs=0;section=None;families=[]
    for row in text.splitlines():
        words=row.partition('#')[0].split()
        if not words:continue
        key,*rest=words
        if key in ('species','buck','buckingham','lennard','morse') and (not rest or key=='lennard' and len(rest)==2 and all(v.isascii() and v.isdigit() for v in rest)):
            section=key
            if key!='species':families.append(key)
        elif key in ('maxcyc','time') and len(rest)==1 and rest[0].isascii() and rest[0].isdigit():section=None
        elif key=='switch' and len(rest)==2 and rest[0] in ('rfo','bfgs','conjugate') and numeric(rest[1]):section=None
        elif section=='species' and key in symbols and len(rest)==1 and numeric(rest[0]) and key not in species:species.add(key)
        elif section in ('buck','buckingham','lennard','morse') and key in symbols and len(rest)>=2 and rest[0] in symbols and all(numeric(x) for x in rest[1:]):pairs+=1
        else:raise ValueError('Use inline species charges and numerical core pair potentials; unsupported GULP record: '+key[:60])
    if species!=symbols or not pairs:raise ValueError('Declare each species charge and at least one pair interaction')
    return {'species':sorted(species),'pair_terms':pairs,'families':list(dict.fromkeys(families))}


def inspect(root,plan):
    folder=root/'inputFold'/plan['stage'];mode=plan['mode']
    if plan['backend'] in DEEPMD:
        if __package__:from .magus_deepmd import selection
        else:from magus_deepmd import selection
        return selection(root,plan)
    if plan['backend']=='mtp-noselect':
        if __package__:from . import magus_mtp_fixed as mtp
        else:import magus_mtp_fixed as mtp
        return mtp.inspect(root,plan,card(folder/'mlip.ini'))
    if plan['backend']=='confine':
        if __package__:from .magus_confine import incar
        else:from magus_confine import incar
        return {'incar':incar(card(folder/'INCAR'),mode)}
    if plan['backend']=='castep':
        if __package__:from .magus_castep import inspect as castep_inspect
        else:from magus_castep import inspect as castep_inspect
        return castep_inspect(root,plan,card(folder/'settings.param'))
    if plan['backend']=='siesta':return {'fdf':fdf(card(folder/'preset.fdf'),mode)}
    return {'keywords':gulp_options(card(folder/'goption.relax'),mode),'potential':gpot(card(folder/'gpot'),plan['symbols'])}
