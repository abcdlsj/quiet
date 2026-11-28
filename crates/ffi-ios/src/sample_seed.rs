//! Curated bilingual sample workspace seeded on first launch when a local
//! iOS workspace is empty, letting the user immediately experience Quiet's
//! calm reading stream, activity heatmap, month scrubber, page hierarchy,
//! callouts, and declarative `view` tables.

use chrono::{Duration, Utc};
use quiet_core::{AddStreamOptions, CreatePageOptions, Result, Workspace};

const SAMPLE_THREAD_ENTRIES: &[(&str, Option<&str>, &[&str], i64)] = &[
    (
        "抄了《呐喊·自序》的第一句：「我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。」当作这周的书签。",
        None,
        &["reading", "鲁迅"],
        0,
    ),
    (
        "Quiet 的核心想法很简单：所有文字都是磁盘上干净可读的 Markdown 文件，没有云端锁死，没有内置 AI 打扰，打开手机就能安静翻阅。",
        Some("关于本地优先的笔记"),
        &["quiet", "notes"],
        0,
    ),
    (
        "Mary Bennet: \"Pride relates more to our opinion of ourselves, vanity to what we would have others think of us.\"",
        None,
        &["reading", "quote"],
        1,
    ),
    (
        "晚饭后散步，桂花开了。想起去年这个时候也在读《社戏》，罗汉豆和八叔的航船，夜风吹过河面有种慢下来的安静。",
        None,
        &["life", "reading"],
        2,
    ),
    (
        "《药》分成四节，像四个镜头：后半夜的街、茶馆、闲谈、清明的坟地。每一节的色调都比上一节更冷，却又在结尾留了一圈红白的花。",
        None,
        &["writing", "鲁迅"],
        4,
    ),
    (
        "Writing session: drafted 640 words on the train without opening a browser tab once. Short chapters keep momentum alive.",
        None,
        &["writing"],
        6,
    ),
    (
        "孔乙己那句「多乎哉？不多也。」要念出声才知道有多好笑，也有多心酸。",
        None,
        &["reading", "鲁迅"],
        9,
    ),
    (
        "Mr. Bennet 的冷幽默几乎全靠对话完成，第一章没有一句多余的叙述。好的开场只需要两个人的性格碰撞。",
        None,
        &["writing", "craft"],
        14,
    ),
    (
        "重读《故乡》的结尾：「其实地上本没有路；走的人多了，也便成了路。」每次读到这里都要停一会儿。",
        None,
        &["reading", "摘抄"],
        22,
    ),
    (
        "iPhone 单手操作的关键不是把桌面侧边栏塞进抽屉，而是把高频入口收进底部大拇指热区：切换随笔与页面、秒搜、右下角随时速记。",
        Some("移动端设计笔记"),
        &["design", "ios"],
        31,
    ),
    (
        "Elizabeth in Chapter V: \"I could easily forgive his pride, if he had not mortified mine.\"\n\nA single sentence that frames the entire emotional arc of the novel.",
        None,
        &["reading", "quote"],
        45,
    ),
    (
        "雨夜整理书架，把过去两年的零散摘抄全部汇进时间流。按年月滑动回顾的时候，能很清楚地看到自己关注点的变化。",
        None,
        &["life", "reflection"],
        63,
    ),
    (
        "周日去植物园走了六公里，拍了温室里的蕨类叶片，决定下周继续补完《日食之影》的观测站设定。",
        None,
        &["life", "writing"],
        88,
    ),
    (
        "Austen opens with \"It is a truth universally acknowledged\" and the whole novel is already inside that irony.",
        None,
        &["reading", "craft"],
        118,
    ),
    (
        "尝试把长随笔直接「提拔为页面」：ULID 保持不变，反向链接不会断，零碎灵感自然长成结构化文档。",
        None,
        &["quiet", "workflow"],
        152,
    ),
    (
        "冬夜煮茶，重新读了一遍去年的读书周记。比起追求完美的分类树，每天诚实写下三行字更重要。",
        None,
        &["life", "reflection"],
        198,
    ),
];

pub fn seed_sample_workspace(ws: &Workspace) -> Result<(usize, usize)> {
    let now = Utc::now();

    let mut stream_count = 0usize;
    for (idx, (content, title, tags, days_ago)) in SAMPLE_THREAD_ENTRIES.iter().enumerate() {
        let ts = now
            - Duration::days(*days_ago)
            - Duration::hours((idx as i64 % 7) + 1)
            - Duration::minutes((idx as i64 * 17) % 55);
        ws.add_stream_entry_with_options(
            content,
            &AddStreamOptions {
                title: title.map(ToOwned::to_owned),
                tags: tags.iter().map(|s| (*s).to_string()).collect(),
                created_ms: Some(ts.timestamp_millis()),
                updated_ms: Some(ts.timestamp_millis()),
                ..Default::default()
            },
        )?;
        stream_count += 1;
    }

    // Structured container page: 《呐喊》 + child chapters
    let nahan = ws.create_page_with_options(&CreatePageOptions {
        title: "呐喊".to_string(),
        tags: vec!["鲁迅".to_string(), "reading".to_string()],
        body: Some(
            r#"## 自序

我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。所谓回忆者，虽说可以使人欢欣，有时也不免使人寂寞，使精神的丝缕还牵着已逝的寂寞的时光，又有什么意味呢，而我偏苦于不能全忘却，这不能全忘的一部分，到现在便成了呐喊的来由。

> [!NOTE]
> 点击下方子页面可直接阅读各篇目正文；在页面顶部点击信息图标可查看属性与反向链接。

```view
id: nahan-chapters
title: 篇目阅读进度
layout: table
updated_by: agent
columns:
  - key: title
    label: 篇目
    type: text
  - key: year
    label: 年份
    type: text
  - key: status
    label: 状态
    type: badge
  - key: notes
    label: 批注
    type: number
rows:
  - { title: "狂人日记", year: "1918", status: { text: "精读完成", color: "green" }, notes: 14 }
  - { title: "孔乙己", year: "1919", status: { text: "重读中", color: "blue" }, notes: 9 }
  - { title: "故乡", year: "1921", status: { text: "待整理", color: "amber" }, notes: 6 }
```
"#
                .to_string(),
        ),
        ..Default::default()
    })?;

    ws.create_page_with_options(&CreatePageOptions {
        title: "狂人日记".to_string(),
        parent: Some(nahan.id.clone()),
        tags: vec!["鲁迅".to_string()],
        body: Some(
            "> 某君昆仲。今隐其名，皆余昔日在中学校时良友；分隔多年，消息渐阙。\n\n\
## 一\n\n\
今天晚上，很好的月光。\n\n\
我不见他，已是三十多年；今天见了，精神分外爽快。才知道以前的三十多年，全是发昏；然而须十分小心。不然，那赵家的狗，何以看我两眼呢？\n\n\
我怕得有理。\n\n\
## 二\n\n\
今天全没月光，我知道不妙。早上小心出门，赵贵翁的眼色便怪：似乎怕我，似乎想害我。\n"
                .to_string(),
        ),
        ..Default::default()
    })?;

    ws.create_page_with_options(&CreatePageOptions {
        title: "孔乙己".to_string(),
        parent: Some(nahan.id.clone()),
        tags: vec!["鲁迅".to_string()],
        body: Some(
            "鲁镇的酒店的格局，是和别处不同的：都是当街一个曲尺形的大柜台，柜里面豫备着热水，可以随时温酒。\n\n\
孔乙己是站着喝酒而穿长衫的唯一的人。他身材很高大；青白脸色，皱纹间时常夹些伤痕；一部乱蓬蓬的花白的胡子。\n\n\
> 多乎哉？不多也。\n"
                .to_string(),
        ),
        ..Default::default()
    })?;

    // Second container page: Pride and Prejudice
    let pride = ws.create_page_with_options(&CreatePageOptions {
        title: "Pride and Prejudice".to_string(),
        tags: vec!["reading".to_string(), "classic".to_string()],
        body: Some(
            "## Chapter I\n\n\
It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.\n\n\
However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.\n"
                .to_string(),
        ),
        ..Default::default()
    })?;

    ws.create_page_with_options(&CreatePageOptions {
        title: "Character Notes".to_string(),
        parent: Some(pride.id.clone()),
        tags: vec!["notes".to_string()],
        body: Some(
            "- [x] Re-read Chapter I dialogue pacing\n\
- [x] Collect Elizabeth & Darcy turning points\n\
- [ ] Compare free indirect discourse across Volume II\n\n\
See also [呐喊](pages/呐喊.md) for parallel reading notes.\n"
                .to_string(),
        ),
        ..Default::default()
    })?;

    // Standalone page: 写作周记
    ws.create_page_with_options(&CreatePageOptions {
        title: "写作周记".to_string(),
        tags: vec!["writing".to_string(), "journal".to_string()],
        body: Some(
            "## 本周节奏\n\n\
- 每天早上在随笔流记下 2–3 条短想法，不纠结标题和分类。\n\
- 周末打开活跃度热力图与「随机漫步」，挑出值得展开的随笔一键升格为页面。\n\n\
> [!TIP]\n\
> 在编辑器中输入时，软键盘上方的快捷条可以一键切换标题、待办列表、引用和插入相册原图。\n"
                .to_string(),
        ),
        ..Default::default()
    })?;

    let stats = ws.stats()?;
    Ok((stream_count, stats.page_count))
}
