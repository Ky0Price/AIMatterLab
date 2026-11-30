import {t} from '../../ui/i18n';
import type {ResourceToolManifest} from '../../../contracts/dto/resource-tools';

type Test = ResourceToolManifest['test'];
export default function MagusResourceInputs({recipe,test,onChange,disabled}:{recipe:ResourceToolManifest;test:Test;onChange:(value:Test)=>void;disabled:boolean}){
 return <fieldset disabled={disabled} data-testid="magus-resource-inputs"><legend>{recipe.name} · {recipe.version}</legend>
  <p>{t('从所选资源读取输入。核对后生成预览，不会立即提交。')}</p>
  {recipe.id.startsWith('magus-native-')&&<p>{t('原生插件模式：按项目配置运行，额外模板和数据用项目文件清单绑定。')}</p>}
  {recipe.id.startsWith('magus-fit-')&&<p>{t('此配置测试会实际训练新势。请使用小型已标注数据，先核对设备和训练步数。')}</p>}
  {recipe.id.startsWith('magus-calculate-external-dp')&&<p>{t('按资源登记的模型编号和 SHA-256 选择冻结图。')} · {recipe.id.endsWith('-cuda')?'GPU':'CPU'} · dp / bwrap · model.yaml</p>}
  {recipe.id==='magus-calculate-external-confine'&&<p>{t('使用有受限势补丁的 VASP；PAW 留在计算资源。')} · vasp_confine / bwrap · INCAR</p>}
  {recipe.id==='magus-calculate-dftb'&&<p>DFTB+ · SCC · {t('配置使用纯碳的周期结构与 C-C 参数文件。项目可另选 H、C 或 H+C；不自动下载参数。')}</p>}
  {recipe.id.startsWith('magus-dataset-')&&<p>{t(recipe.id.startsWith('magus-dataset-dp-otf')?'按元素组成导出 DeePMD 数据，不划分训练集或拟合势。':'训练数据划分，不加载势或启动拟合。')} · dataset.yaml + labels.traj · {t('已有周期结构的能量、力与应力标签')}</p>}
  {recipe.id==='magus-summary-phase'&&<p>Cu–Ag · {t('输入须含每个纯元素端元；各帧的每原子焓应使用相同计算方法、能量参照和压力。')}</p>}
  {recipe.id==='magus-search-binary-emt'&&<p>EMT · {t('二元变组成搜索')} · CPU · config.yaml + formula-pool.txt + inputFold/EMT/emt.yaml</p>}
  {['magus-calculate-kim','magus-search-kim'].includes(recipe.id)&&<p>OpenKIM · CPU · <code>MainCalculator.model</code> · {t('使用计算节点系统集合中已安装的 Portable Model。配置测试将绑定该势及其驱动；项目不能替换为同名文件。')}</p>}
  {recipe.id==='magus-calculate-ani'&&<p>ANI-1ccx · CPU · H/C/N/O · PBC = false · inputFold/ANI/ani.yaml: {'{}'}</p>}
  {recipe.id==='magus-calculate-xtb'&&<p>xTB · {t('非周期分子：应力不适用。')} · CPU · inputFold/XTB/xtb.yaml</p>}
  {recipe.id==='magus-search-tblite'&&<p>TBLite · {t('结构搜索')} · CPU · config.yaml + inputFold/TB/tblite.yaml</p>}
  {recipe.id==='magus-calculate-tblite'&&<p>TBLite · {t('紧束缚计算')} · CPU · inputFold/TB/tblite.yaml</p>}
  {recipe.id==='magus-search-qe-relax-train-nep'&&<p>{t('初始池使用 pw.scf，每一代使用 pw.relax；训练集追加选中的离子弛豫末态。')}</p>}
  {['magus-search-qe-train-nep','magus-search-qe-relax-train-nep'].includes(recipe.id)&&<p>{t('队列分配一张 GPU；在同一环境登记 pw、nep 和 bwrap。')}</p>}
  {recipe.id==='magus-search-qe'&&<p>{t('候选晶胞固定，离子由 QE 弛豫。')} · pw.relax · UPF · pw / bwrap</p>}
  {recipe.id==='magus-calculate-qe-relax'&&<p>{t('固定晶胞离子弛豫')} · pw.relax · UPF · pw / bwrap</p>}
  {recipe.id==='magus-calculate-qe'&&<p>{t('在队列环境登记 pw（pw.x）和 bwrap。选择 PW 输入模板、结构轨迹和 UPF 赝势；作业只进行电子自洽计算。')}</p>}
  {recipe.id.startsWith('magus-search-smfr')&&<p>{t('绑定元素组成池，在配置中填写 spg_miner 或 frag_gen。需要支持 pymatgen 的计算环境。')}</p>}
  {recipe.id.startsWith('magus-search-pa')&&<p>{t('PaMagus 测试使用一次双 CPU 分配。请登记 bwrap，并在配置中设置 num_para_generator: 2 和 num_para_calc: 2。')}</p>}
  {recipe.id.startsWith('magus-search-queue')&&<p>{t('此测试会提交父搜索和生成子作业。请登记 bwrap，在配置中选择相同队列、numCore: 1 和 numParallel: 2。默认最多 4 个子作业。')}</p>}
  {recipe.id==='magus-generate-layer-pool'&&<p>{t('二维原子层几何')} · plane (1–17) / layer (1–80) · config.yaml + formula-pool.txt</p>}
  {recipe.id==='magus-generate-molecular-pool'&&<p>{t('分子晶体几何')} · molMode: true · formulaType: fix / var · config.yaml + formula-pool.txt + 2 XYZ</p>}
  {(recipe.id.startsWith('magus-generate-workers')||['magus-generate-layer-pool','magus-generate-molecular-pool'].includes(recipe.id))&&<p>{t('多进程生成需要在队列环境登记 bwrap，并为每个生成进程分配一个 CPU。')}</p>}
   {['magus-search-train-nep','magus-search-queue-train-nep'].includes(recipe.id)&&<p>{t('该功能在队列分配的一张 GPU 上训练。请先在所选队列环境中登记名为 nep 的 GPUMD 训练程序。')}</p>}
   {Object.entries(test.inputs).map(([port,source])=><label key={port}>
   {t(port.startsWith('model-')?'已有 NEP 势文件':port==='config'?'MAGUS 配置':port==='structures'?'输入结构':port)} · <code>{recipe.inputs[port].filename}</code>
   {'path' in source?<input required aria-label={recipe.inputs[port].filename} value={source.path} onChange={e=>onChange({...test,inputs:{...test.inputs,[port]:{path:e.currentTarget.value}}})}/>:<textarea required aria-label={recipe.inputs[port].filename} value={source.text} rows={port==='config'?7:2} onChange={e=>onChange({...test,inputs:{...test.inputs,[port]:{text:e.currentTarget.value}}})}/>}
  </label>)}
  <small>{t('预期产物')} · {Object.values(recipe.outputs).map(item=>item.filename).join(' · ')}</small>
 </fieldset>;
}
