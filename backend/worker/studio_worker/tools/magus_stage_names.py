# Generated from contracts/tools/magus-stage-chain.json.
PROFILES = {"emt":{"calculator":"emt","inputs":{"settings":["emt.yaml","yaml"]}},"lj":{"calculator":"lj","inputs":{"settings":["lj.yaml","yaml"]}},"nep-noselect":{"calculator":"nep-noselect","inputs":{"model":["nep.txt","nep-model"]}},"tblite":{"calculator":"tblite","inputs":{"settings":["tblite.yaml","yaml"]}},"xtb":{"calculator":"xtb","inputs":{"settings":["xtb.yaml","yaml"]}},"quip-sw":{"calculator":"quip","inputs":{"settings":["quip.yaml","yaml"],"model":["potential.xml","quip-xml"]}},"quip-gap":{"calculator":"quip","inputs":{"settings":["quip.yaml","yaml"],"model":["gap.xml","quip-xml"]}}}
DEFAULT = "EMT:emt,LJ:lj"
MOLECULAR_ONLY = ["xtb"]
MAX_STAGES = 12
