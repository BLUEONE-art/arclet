// Synthetic public fixtures only. No personal bookmarks or internal websites.
const mark = (id, title, url) => ({ id, title, url });
export const currentUrl = 'https://example.com/workspace/scenarios';
export const tree = [{ id: '0', title: '', children: [
  { id: '1', title: '书签栏', folderType: 'bookmarks-bar', children: [
    { id: 'work', title: '工作台', children: [
      mark('space', 'Workspace · 场景管理', currentUrl),
      mark('bpm', '工单管理', 'https://example.com/requests'),
      mark('meego', '项目看板', 'https://example.com/projects'),
      { id: 'docs', title: '项目文档', children: [
        mark('design', '产品设计文档', 'https://example.com/docs/product'),
        mark('weekly', '工作计划', 'https://example.com/docs/weekly'),
      ] },
    ] },
    { id: 'dev', title: '开发工具', children: [
      mark('code', '代码仓库', 'https://example.com/repos'),
      mark('scm', '构建发布', 'https://example.com/builds'),
      mark('github', 'GitHub', 'https://github.com/'),
      mark('mdn', 'MDN · Web 开发文档', 'https://developer.mozilla.org/zh-CN/'),
      mark('issue-a', '工单 1001', 'https://example.com/ticket?id=1001#detail'),
      mark('issue-b', '工单 1002', 'https://example.com/ticket?id=1002#detail'),
    ] },
    { id: 'inspiration', title: '设计灵感', children: [
      mark('figma', 'Figma · 设计文件', 'https://www.figma.com/'),
      mark('dribbble', 'Dribbble', 'https://dribbble.com/'),
    ] },
    { id: 'life', title: '生活与旅行', children: [
      mark('music', '我的音乐', 'https://music.example.com/'),
      mark('trip', '旅行计划', 'https://example.com/travel'),
    ] },
  ] },
  { id: '2', title: '其他书签', children: [mark('other', '稍后阅读', 'https://example.com/later')] },
] }];
