const files=/^(?:INCAR|KPOINTS|INPUT|pw\.(?:scf|relax)|in\.(?:scf|relax)|goption\.(?:scf|relax)|gpot|[A-Za-z0-9][A-Za-z0-9_.+-]*\.(?:ya?ml|ini|param|fdf|json|mdp))$/i;
export const magusTemplateTextLimit=256*1024;
export function isMagusTemplateName(name){
 return typeof name==='string'&&name.length<=240&&files.test(name)&&!/(?:^|[._-])(?:secrets?|credentials?|passwords?|tokens?|private[-_]?keys?|api[-_]?keys?)(?:[._-]|$)/i.test(name);
}
export function isMagusTemplatePath(name){
 return typeof name==='string'&&name.length<=240&&/^inputFold\/[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}\//.test(name)&&isMagusTemplateName(name.split('/').slice(2).join('/'));
}
export function isMagusTemplateText(text){
 return typeof text==='string'&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)&&new TextEncoder().encode(text).length<=magusTemplateTextLimit;
}
