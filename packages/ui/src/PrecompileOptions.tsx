export function PrecompileOptions({locale,value,supported,compiled,onChange}: {
  locale:'zh'|'en';value:boolean;supported:boolean;compiled:boolean;onChange(value:boolean):void;
}) {
  const zh=locale==='zh';
  return <details className="precompile-options"><summary>{zh?'预编译发行作品':'Precompile release'}</summary>
    <label className="check"><input type="checkbox" checked={value} disabled={!supported || compiled} onChange={event=>onChange(event.target.checked)}/>{zh?'导出前编译全部脚本并移除积木数据':'Compile all scripts and remove block data before export'}</label>
    <p className="hint">{compiled ? (zh?'此作品已经包含预编译后的脚本，出于安全考虑不会直接打包，请使用原始作品。':'This project already contains compiled scripts and is not packaged as-is for safety. Use the original project.') : !supported ?
      (zh?'当前安装的 Gandi 运行时尚不支持预编译。':'The installed Gandi runtime does not support precompilation.') :
      (zh?'增加打包时间，需要启用编译器。遇到不支持的脚本会停止导出；保留原始作品以便修改。':'Increases packaging time and requires the compiler. Unsupported scripts stop the export; keep the original project for editing.')}</p>
    <p className="hint">{zh?'生成的 JavaScript 和素材仍可读取；预编译不提供加密。':'Generated JavaScript and media remain readable. Precompilation does not encrypt them.'}</p>
  </details>;
}
