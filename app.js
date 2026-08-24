const initialEntries = [
  {
    id: 'one', type: 'short', body: '今天真的很烦。', time: '刚刚', tags: ['随笔']
  },
  {
    id: 'two', type: 'long', body: '有时候我觉得，记录不是为了把生活整理得井井有条。\n\n只是想在某个很久以后的下午，重新遇见现在的自己。那时这些话也许已经失去了当时的语境，但还会留下某种温度。', time: '昨天', tags: ['随笔', '生活']
  },
  {
    id: 'three', type: 'image', body: '海边的风很大，脑子里突然安静下来。', time: '8 月 21 日', tags: ['灵感', '写作'], image: true, caption: '没有目的地走了很久。'
  },
  {
    id: 'four', type: 'normal', body: '下午和团队对了一遍下周的计划。真正需要解决的不是事情太多，而是每件事都看起来同样重要。', time: '8 月 19 日', tags: ['工作', '备忘']
  },
  {
    id: 'five', type: 'short', body: '想写一个人，专门替别人保管秘密。', time: '8 月 17 日', tags: ['小说', '灵感']
  }
];

let entries = [...initialEntries];
let activeFilter = '';
const stream = document.querySelector('#stream');
const emptyState = document.querySelector('#emptyState');
const composer = document.querySelector('#composer');
const composerEditor = document.querySelector('#composerEditor');
const drawer = document.querySelector('#drawer');
const drawerTitle = document.querySelector('#drawerTitle');
const drawerBody = document.querySelector('#drawerBody');
const scrim = document.querySelector('#scrim');

function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

function sanitizeHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script, style, iframe, object, embed').forEach((node) => node.remove());
  template.content.querySelectorAll('*').forEach((node) => {
    [...node.attributes].forEach((attribute) => {
      const safeLink = node.tagName === 'A' && attribute.name === 'href' && /^(https?:|mailto:)/i.test(attribute.value);
      const safeImage = node.tagName === 'IMG' && attribute.name === 'src' && /^(https?:|data:image\/)/i.test(attribute.value);
      if (safeLink || safeImage) return;
      node.removeAttribute(attribute.name);
    });
  });
  return template.innerHTML;
}

function entryBody(entry) {
  if (entry.html) return entry.html;
  return escapeHtml(entry.body).replace(/\n/g, '<br>');
}

function renderEntries() {
  const query = document.querySelector('#searchInput').value.trim().toLowerCase();
  const visible = entries.filter((entry) => {
    const haystack = `${entry.body} ${entry.tags.join(' ')}`.toLowerCase();
    return haystack.includes(query) && (!activeFilter || entry.tags.includes(activeFilter));
  });

  stream.innerHTML = visible.map((entry) => `
    <article class="entry ${entry.type}" tabindex="0">
      <div class="entry-meta"><span class="entry-dot"></span><span>${entry.time}</span></div>
      <div class="entry-body">${entryBody(entry)}</div>
      ${entry.image ? '<div class="entry-image" role="img" aria-label="海边的抽象图片"></div>' : ''}
      ${entry.caption ? `<div class="entry-caption">${escapeHtml(entry.caption)}</div>` : ''}
      <div class="entry-tags">${entry.tags.map((tag) => `<button class="tag" data-tag="${escapeHtml(tag)}"># ${escapeHtml(tag)}</button>`).join('')}</div>
    </article>
  `).join('');
  emptyState.hidden = visible.length !== 0;
  stream.querySelectorAll('[data-tag]').forEach((button) => button.addEventListener('click', () => filterByTag(button.dataset.tag)));
}

function filterByTag(tag) {
  activeFilter = activeFilter === tag ? '' : tag;
  document.querySelector('#searchInput').value = '';
  closeDrawer();
  renderEntries();
}

function openComposer() {
  composer.hidden = false;
  document.body.classList.add('modal-open');
  window.setTimeout(() => composerEditor.focus(), 30);
}

function closeComposer() {
  composer.hidden = true;
  document.body.classList.remove('modal-open');
}

function openDrawer(kind) {
  drawerTitle.textContent = kind === 'tags' ? '标签' : '目录';
  const tagCounts = entries.flatMap((entry) => entry.tags).reduce((counts, tag) => ({ ...counts, [tag]: (counts[tag] || 0) + 1 }), {});
  drawerBody.innerHTML = kind === 'tags' ? `
    <div class="drawer-section"><p class="drawer-label">所有标签</p><div class="drawer-list">
      ${Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).map(([tag, count]) => `<button class="drawer-item" data-tag="${escapeHtml(tag)}"><span># ${escapeHtml(tag)}</span><small>${count}</small></button>`).join('')}
    </div></div>
    <div class="drawer-section"><p class="drawer-label">当前筛选</p><p class="intro">${activeFilter ? `正在查看 #${escapeHtml(activeFilter)}` : '没有筛选，查看全部内容'}</p></div>
  ` : `
    <div class="drawer-section"><p class="drawer-label">我的目录</p><div class="drawer-list">
      <button class="drawer-item"><span>工作</span><small>12</small></button>
      <button class="drawer-item"><span>写作</span><small>8</small></button>
      <button class="drawer-item"><span class="indented">└ 小说</span><small>5</small></button>
      <button class="drawer-item"><span>备忘</span><small>21</small></button>
    </div></div>
    <div class="drawer-section"><p class="drawer-label">说明</p><p class="intro">目录只在你需要整理时出现。新内容永远先保存，不必选择归属。</p></div>
  `;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  scrim.hidden = false;
  drawerBody.querySelectorAll('[data-tag]').forEach((button) => button.addEventListener('click', () => filterByTag(button.dataset.tag)));
}

function closeDrawer() {
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  scrim.hidden = true;
}

document.querySelector('#composeOpen').addEventListener('click', openComposer);
document.querySelector('#composeClose').addEventListener('click', closeComposer);
document.querySelector('#composeSave').addEventListener('click', () => {
  const body = composerEditor.innerText.trim();
  const hasImage = composerEditor.querySelector('img');
  if (!body && !hasImage) return composerEditor.focus();
  entries.unshift({ id: `entry-${Date.now()}`, type: body.length < 18 && !hasImage ? 'short' : 'normal', body, html: sanitizeHtml(composerEditor.innerHTML), time: '刚刚', tags: ['未整理'] });
  composerEditor.innerHTML = '';
  closeComposer();
  renderEntries();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
document.querySelectorAll('[data-command]').forEach((button) => {
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    composerEditor.focus();
    document.execCommand(button.dataset.command, false, button.dataset.value || null);
  });
});
document.querySelector('#imageInsert').addEventListener('click', () => document.querySelector('#imageInput').click());
document.querySelector('#imageInput').addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (!file) return;
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    composerEditor.focus();
    document.execCommand('insertImage', false, reader.result);
  });
  reader.readAsDataURL(file);
  event.target.value = '';
});
document.querySelector('#searchToggle').addEventListener('click', () => {
  const bar = document.querySelector('#searchBar');
  bar.hidden = !bar.hidden;
  if (!bar.hidden) document.querySelector('#searchInput').focus();
});
document.querySelector('#searchClose').addEventListener('click', () => { document.querySelector('#searchBar').hidden = true; });
document.querySelector('#searchInput').addEventListener('input', renderEntries);
document.querySelector('#tagsToggle').addEventListener('click', () => openDrawer('tags'));
document.querySelector('#foldersToggle').addEventListener('click', () => openDrawer('folders'));
document.querySelector('#drawerClose').addEventListener('click', closeDrawer);
scrim.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!composer.hidden) closeComposer();
    else if (!document.querySelector('#searchBar').hidden) document.querySelector('#searchBar').hidden = true;
    else closeDrawer();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') { event.preventDefault(); openComposer(); }
});

renderEntries();
