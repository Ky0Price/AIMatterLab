/** Labels and ordering presented by the renderer; not execution availability. */
export const engines=[
 ['gpumd.neb','GPU-Sampling · NEB'],['gpumd.md','GPUMD · 传统 MD'],['pydyn.md','PyDyn · 传统 MD'],['pygas.build','pyGAS · Bias 构建'],
 ['bias.validate','pyGAS · 产物验证'],['gpumd.sampling','GPUMD · GPU-Sampling'],['pydyn.sampling','PyDyn · pyGAS'],
 ['nep.analyze','NEP · 回归图'],['nep.train','NEP · 训练'],['nep.eval','NEP · 测试'],['hotpp.train','HotPP · 训练'],
 ['hotpp.eval','HotPP · 测试'],['hotpp.export','HotPP · 模型导出'],['pygas.reweight','WTMetaD · 重加权'],
 ['pygas.opes-reweight','OPES · 重加权'],['trajectory.density','轨迹分析 · 原子数密度'],
 ['magus.generate','MAGUS · 结构生成'],['magus.calculate','MAGUS · 结构计算'],['magus.search','MAGUS · 结构搜索'],
 ['magus.validate','MAGUS · 输入校验'],['magus.doctor','MAGUS · 环境诊断'],['magus.explain-error','MAGUS · 错误诊断']
];
