export function addNativeControl(root) {
  const row = document.createElement('div'); row.className = 'native-tools';
  const status = document.createElement('span'); status.className = 'native-state';
  status.textContent = 'Chrome原生标签栏 · 搜索和勾选不会恢复整组';
  const help = document.createElement('button'); help.type = 'button'; help.className = 'native-control'; help.textContent = '使用说明';
  help.onclick = () => {
    status.textContent = '先选范围再搜索；单击开一页，多选只开勾选项。已关闭目录来自本机记录或书签，不是Chrome保存组接口。';
  };
  row.append(help, status); root.append(row);
}
