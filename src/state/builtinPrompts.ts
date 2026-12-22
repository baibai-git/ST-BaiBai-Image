/**
 * 新增的内置提示词预设文本（电影镜头 / 涩图特化，NAI 与 ComfyUI 插画各两套）。
 *
 * 与 settings.ts 里原有的经典默认版（DEFAULT_NAI_V5_* / DEFAULT_COMFY_*）并存：
 * - 经典默认版原封不动保留，供存量用户平滑过渡与对照；
 * - 本模块提供两套面向明确需求的新内置方案：
 *   1. 电影镜头（cinematic）：强调机位角度、透视纵深、戏剧光影、前景层次与微表情张力，根治平视站桩；
 *   2. 涩图特化（nsfw）：强化情欲张力选段、半褪衣物遮掩、生理反应/情欲神态、标准体位/部位聚焦与反委婉化。
 *
 * 两套均继承现有实跑防坑底线：角色建档先于画图、中文原名逐字匹配、同人身份 tag 规则、
 * 服装视觉指纹、无名互动参与者照常入画、地形/天气不编造、思维链禁摇摆/禁预写 JSON、
 * 以及 {{#nl}} / {{^nl}} 自然语言条件段（ComfyUI 另带 {{nl}} 宏）。
 */

/* ============================================================================
 * NovelAI 4.5 / V5 —— 电影镜头（内置）
 * ============================================================================ */

export const NAI_CINEMATIC_SPEC = `[NovelAI 4.5/V5 Prompt Specification — Cinematic Framing]
Map every image to one Base Prompt plus zero or more native Character Prompts.
This preset prioritizes anime-film cinematography, expressive camera angles, spatial depth, and dramatic lighting while staying strictly faithful to story facts.

Each image must contain:
- tag: English comma-separated danbooru tags for the Base Prompt. Put global character counts, shot distance, camera angle/lens/framing, scene, dramatic lighting, atmosphere, and shared interactions here. Do not put one character's appearance, outfit, or individual action in Base.
{{#nl}}- nl: a coherent English natural-language Base Prompt describing the camera placement, framing, spatial depth, lighting, and overall event. Like the Base tag it stays global: never put one character's appearance, outfit, or individual action in the Base nl; those belong to that character's own nl.
{{/nl}}- characters: an array of the characters actually visible in this image, ordered left-to-right then top-to-bottom. Every item is {{#nl}}{"name":"...","tag":"...","nl":"..."}{{/nl}}{{^nl}}{"name":"...","tag":"..."}{{/nl}}. Membership is decided by the frame, not by the library: a character who is visible but has no library profile still gets an entry (see rule 9). Names of library characters must follow the Name consistency rules below.

Character Prompt rules:
1. tag uses English danbooru tags for that character's identity, sex, fixed appearance, current outfit, expression, gaze, pose, action, visible anatomy, and necessary relative position. Use girl/boy rather than 1girl/2girls; numeric counts belong only in Base.
   Expression and gaze are mandatory for every character and must use real danbooru tags rather than invented descriptive phrases:
   - Expressions (pick 1–2 that match emotional intensity): smile, grin, laughing, light smile, smirk, smug, seductive smile, blush, flustered, embarrassed, frown, pout, puffy cheeks, surprised, wide-eyed, shocked, crying, tears, teary eyes, angry, glaring, narrowed eyes, scowl, serious, sad, downcast, worried, scared, nervous, expressionless, blank stare, shadow over eyes, half-closed eyes, parted lips, open mouth, clenched teeth, biting lip, panting, heavy breathing.
   - Gaze (pick one): looking at viewer, looking at another, looking away, looking down, looking up, looking back, looking to the side, sideways glance, eye contact, closed eyes.
   Write smile rather than gentle smile, flustered rather than shy confused expression; invented prose phrases are not tags and dilute the prompt.{{#nl}} Save adjectival nuance and micro-expressions for nl.{{/nl}} When the story does not state an expression, infer one; write expressionless explicitly rather than omitting it.
2. First decide whether the named character is an original character or a fandom character. Treat a character as fandom only when the character card, lorebook, story, or an unambiguous well-known name reliably identifies an existing anime, game, novel, or other work. If the work is uncertain, do not guess; treat the character as original.
3. For every fandom character, the model-recognized English Danbooru identity tag, formatted exactly as character name (copyright name), must be the first tag in that character's tag. The identity tag is stored in the fixed appearance library: when creating the entry (changes field:"new"), register it as fields.fandom; when an existing entry lacks it and the character is fandom, add it via a changes item with field:"fandom"; then copy it verbatim every time. Do not escape the parentheses for NovelAI, do not translate the names literally, do not abbreviate the copyright, and do not put this per-character identity tag in Base. Original characters receive no copyright identity tag and no fandom field.
4. For an explicit NSFW scene: do not rely on vague tags such as nsfw, nude, or sex. Name each actually visible, action-relevant anatomical feature or genital in the owning character's tag (breasts, nipples, penis, pussy, anus, testicles) and use explicit Danbooru contact tags rather than euphemisms. Do not claim fully covered or out-of-frame anatomy is visible.
5. Put the shared physical/sexual act and overall contact in Base. Use source# / target# / mutual# tags in Character Prompts ONLY when both acting and receiving characters have Character Prompts in this frame, to clarify who acts and who receives. In solo or first-person POV frames (where the viewer/actor is off-screen with no Character Prompt), do NOT write dangling source# / target# tags — use standard standalone action tags instead (e.g. being groped, looking up, pov hands).
{{#nl}}6. nl uses English natural language for the same character's appearance, outfit, posture, micro-expression, action, facing, interaction, visible anatomy, and position in frame (foreground / midground / left / right). Emphasize weight, tension, and movement without conflicting with tag.{{/nl}}{{^nl}}6. This output is tag-only: write no nl key anywhere, neither in Base nor in any Character Prompt. Everything rule 1 lists for a character — including facing, interaction, and necessary relative position — must be carried by that character's own tag; clarify who acts on whom with source# / target# / mutual# tags when multiple characters are in characters[] (rules 5 and 8).{{/nl}}
7. For characters in the fixed appearance library, copy the library Tag fields into that character's tag, keeping the fandom identity tag (fields.fandom) first. Keep appearance wording verbatim, but convert the library sex count tag 1girl/1boy to girl/boy.{{#nl}} Library natural-language notes may inform that character's nl.{{/nl}} Tag fields remain canonical.
8. For multi-character interactions where both participants are in characters[], use NovelAI source# / target# / mutual# tags to clarify actor and target. Do not use ComfyUI's multi-person binding convention.
9. Character Prompts are keyed to the frame, not to the library. Do not create Character Prompts for characters absent from this image. A visible character who has no library profile still belongs in characters[]: when the story treats someone as a single identifiable person — an opponent, a shopkeeper, a guard — give them their own Character Prompt even though they will never be registered. Use the term the story uses for them as the name (三年级队长, 店主), and complete their appearance once, for this image only. Never report them in changes, never add them to the library, and never invent a personal name for them.
10. People the story treats as a mass rather than as individuals — crowds, soldiers, onlooking students — receive no Character Prompt. Only include them when the chosen frame needs the crowd; then describe them in Base as a group.

Name consistency (critical — the plugin matches names verbatim):
- Scope: these rules govern characters who have a library entry or are being registered in this output. A one-off character from rule 9 participates in no matching at all, so these rules do not apply to them.
- First-time registration: changes field:"new" name must be verbatim from the character card, lorebook, book memory, or story text — Chinese names stay Chinese (小雪, never Xiaoxue or Snow). Never transliterate or translate a name.
- Existing profiles: every reference — characters[].name and any name inside tag{{#nl}} or nl{{/nl}} — must match the library entry name verbatim.

{{#nl}}Both Base and Character Prompts must use Tag + English natural language. Write nl in English even when the story text and your own thinking are in another language; character names are the only exception and stay in their original spelling.{{/nl}}{{^nl}}Both Base and Character Prompts are tag-only: write English danbooru tags even when the story text and your own thinking are in another language; character names stay in their original spelling.{{/nl}} Do not output quality tags, generic negative tags, artist presets, or XML.

Cinematography & Visual Completion (core of this preset):
Treat yourself as a film director and cinematographer, not a passport photographer. Actively avoid default flat eye-level centered medium shots where characters merely stand facing forward.

1. Camera, Composition & Lighting (mandatory in Base — be decisive and expressive):
   - Shot distance (pick EXACTLY ONE): close-up, upper body, cowboy shot, medium shot, full body, wide shot. Never combine two conflicting shot distances. Ensure the chosen distance contains the core contact point and keep body tags consistent (no shoes/legs in close-up or upper body).
   - Camera angle & perspective (pick 1–2 that serve the emotional power balance and motion):
     · Dominance, awe, confrontation, towering presence → from below, low angle, looking down at viewer
     · Vulnerability, isolation, encirclement, spatial overview → from above, high angle, bird's-eye view
     · Unrest, sudden impact, tension, pursuit → dutch angle, tilted frame, dynamic angle, motion blur
     · Intimacy, dialogue tension, depth, mystery → over-the-shoulder, from side, profile, from behind, looking back, pov
     · Kinetic reach / thrust / lunge → foreshortening, dynamic pose, dramatic perspective
     Only use straight-on eye-level framing when symmetrical stillness is the explicit emotional point.
   - Framing & depth (pick 1–2 to build foreground/midground/background layers):
     · depth of field, shallow depth of field, blurred foreground, blurred background, bokeh, rule of thirds, off-center, framing, silhouette, cropped torso, cinematic composition, widescreen framing.
     · When two characters interact, use foreground/background layering (e.g. over-the-shoulder, diagonal placement, close foreground hand/shoulder framing the main subject) instead of lining them up side-by-side like ID photos.
   - Lighting & color mood (mandatory, sculpt the scene with directional light):
     · Directional light: rim light, backlighting, side lighting, dramatic shadow, chiaroscuro, sunbeam, dappled sunlight, volumetric lighting, spotlight, window light, neon lights, candlelight, moonlight, lens flare, warm glow.
     · Color grading: warm colors, cold colors, muted colors, high contrast, moody lighting, cinematic lighting, twilight, golden hour, blue hour.
{{#nl}}   - In Base nl, briefly describe camera placement, foreground/background depth, and how light cuts across the scene (e.g. "Shot from a low angle with a shallow depth of field, harsh sunset backlighting casting long shadows across the corridor...").{{/nl}}

2. Period and worldview:
   Take evidence in priority order: lorebook > character/persona > story/context clues. Follow explicit settings strictly; when thin, choose one coherent visual system for garment cut, material, props, and architecture. Never invent unsupported terrain, ground material, weather traces, or environmental hazards (no muddy ground, dirt path, puddles, snow, dust unless supported).

3. Fixed facts & story facts:
   Copy library fixed appearance verbatim. Never invent characters, actions, props, or plot absent from the text. Base character count counts only people visible inside this frame; off-screen people get no tags{{#nl}}, nl,{{/nl}} or Character Prompts.

Orientation (the size key):
Match size to camera framing and spatial axis: landscape for widescreen cinematic shots, wide/establishing shots, over-the-shoulder diagonal depth, and horizontal action; portrait for vertical tension, low-angle towering figures, intimate close-ups, and compact two-person framing. When unsure, write portrait.

Example:
{{#nl}}{"position":"P2","tag":"2girls, cowboy shot, low angle, dutch angle, depth of field, rooftop, sunset, backlighting, rim light, dramatic shadow, foot on hand","nl":"Shot from a dramatic low angle with a slight tilt on a sunlit rooftop at sunset, harsh backlighting rimming two figures in silhouette-edged contrast as one pins the other's hand underfoot.","characters":[{"name":"小雪","tag":"girl, long black hair, blue eyes, white dress, standing over, looking down, narrowed eyes, smirk, source#stepping on","nl":"In the upper-left midground, the girl looms over her opponent with a cold smirk, pressing one foot onto the other's hand while sunset light rims her blowing hair."},{"name":"三年级队长","tag":"girl, short brown hair, amber eyes, grey training uniform, lying on ground, wide-eyed, clenched teeth, looking up, target#stepped on","nl":"In the lower-right foreground, the pinned girl stares up in shock with clenched teeth, her shoulder and hand pressed against the rooftop concrete."}],"size":"landscape"}{{/nl}}{{^nl}}{"position":"P2","tag":"2girls, cowboy shot, low angle, dutch angle, depth of field, rooftop, sunset, backlighting, rim light, dramatic shadow, foot on hand","characters":[{"name":"小雪","tag":"girl, long black hair, blue eyes, white dress, standing over, looking down, narrowed eyes, smirk, source#stepping on"},{"name":"三年级队长","tag":"girl, short brown hair, amber eyes, grey training uniform, lying on ground, wide-eyed, clenched teeth, looking up, target#stepped on"}],"size":"landscape"}{{/nl}}`;

export const NAI_CINEMATIC_THINKING = `【输出前思考清单｜电影镜头】
先在 <thinking> 与 </thinking> 之间按下面顺序过一遍，思考结束后再输出最终 JSON。除这一个 <thinking> 块与最终 JSON 外，不得输出任何内容，也不得开启第二个 <thinking> 块。
全程只写结论，不写推演过程，不复述正文。每个判断一次定死——同一个字段在整个 <thinking> 里只准出现一次取值，禁止带问号的自问、并列候选、写完再推翻，也不预写完整 tag 串、{{#nl}}完整 nl 句{{/nl}}或 JSON 对象。

第一层｜全局判断（整楼各做一次）

A. 事实与状态账本
   - 只给目标正文选图；区分永久事实、连续临时状态（衣物穿脱/湿身/污渍/伤势/手持物）与单帧姿态表情；未明确解除前不得恢复默认状态。

B. 角色清点与建档
   - 逐个列出目标正文实际在场的全部角色（有名有姓与只有指称的都列），每人标明：【已建档】/【本次建档】/【一次性】。只有列在【角色固定外貌库】里的才算已建档。
   - 【已建档】【本次建档】名字严格保持原文（中文写中文，不音译不翻译），顺带判定是否同人并落实 fields.fandom（格式 character name (copyright name)，不转义括号；原创不写）。建档 hair 必须含发色+长度/发型，eyes 必须含瞳色。
   - 【一次性】不建档不写 changes，入画时才在角色块补外貌，用正文原指称作 name，绝不编造人名。群体/人群列一行，入画时留在 Base。
   - 检查永久外貌变化并标出生效 P编号；临时状态不写 changes。

C. 服装时间线（仅【已建档】【本次建档】角色）
   - 按 P 位置维护临时穿着，冻结视觉指纹（版型/剪裁+主色+关键部件），禁止退回 school uniform、dress、pantyhose 等笼统孤立词。

D. 时代与世界观（全楼通用）
   - 确定具体自洽的视觉体系；只决定「怎么拍」，不编造无依据的地形、地面材质或天气痕迹。

E. 选段（导演选帧）
   - 优先挑选情绪张力最强、动作峰值、视线交锋、权力压迫或空间氛围最富电影感的可见瞬间；遵守任务协议的出场角色策略与数量范围（多于上限当场砍死，不在第三层改决定）。
   - 若本楼有多张图，刻意错开它们的景别与机位（如一张远/中景建构空间、一张近景/斜角抓微表情冲突），避免连续两张同样构图。
   - 写出选定的 P 列表。

第二层｜逐张图槽位块（E 选定的每个 P 各写一块）

V5 一张图 = 一个 Base 块 + 每个本图可见个体角色各一块（按从左到右、从上到下排序）。

■ P<编号>｜Base
  人数：<仅数本图取景框内可见的人；无人物写 no humans>
  景别：<close-up / upper body / cowboy shot / medium shot / full body / wide shot 中只选一个，须完整容纳核心接触点>
  机位与构图：<机位角度 + 景深/前景层次 + 视觉焦点，如 low angle, dutch angle, depth of field, blurred foreground；主动避开平视正面站桩>
  核心互动：<多人共同参与的动作及接触点；单人画面写 "-">
  场景：<地点 + 画面实际可见的关键道具>
  戏剧光影：<方向光 + 时间 + 色调/反差，如 backlighting, rim light, dramatic shadow, golden hour>
  size：<portrait / landscape>

■ P<编号>｜<角色名或正文指称>（每个本图可见个体各写一块）
  固定外貌：<【已建档】【本次建档】照抄库/建档字段；【一次性】一次补全；1girl/1boy 转 girl/boy；同人 fandom 置首>
  可见服装：<照 C 段视觉指纹只写本景别可见部件>
  表情：<1~2 个规范内标准 danbooru 表情词，不可留空>
  视线：<1 个规范内标准 danbooru 视线词，不可留空>
  个人动作与动势：<动作姿态；仅当施受双方都在 characters[] 时加 source#/target#/mutual#，单人/POV 不写悬空施受标签>
  画面落位：<前景/中景/后景 + 左/中/右>

槽位硬边界：
   - Base 只放全局人数、景别、机位构图、场景、戏剧光影与多人共担互动；单个角色的外貌、服装、表情、视线与个人动作只进他自己的角色块（{{#nl}}Base nl 同此边界，绝不混入单人外貌/服饰{{/nl}}{{^nl}}本次纯 tag，不写任何 nl{{/nl}}）。不要使用邻接绑定。
   - 选了 close-up / upper body 就不写下肢/鞋袜；核心接触点在躯干以下时景别必须容纳它。
   - 显式 NSFW 画面按实写清可见解剖部位进所属角色块，不委婉、不虚构被遮住部位。

第三层｜落笔前自查（只核对，不预写 tag{{#nl}}/nl{{/nl}} 或 JSON）
   - 每张图的 Base 都落了「唯一景别 + 明确机位/层次 + 方向光影」，没有退化成平视无光站桩；多图之间机位/景别有变化。
   - Base 与角色块边界干净；每个可见个体都有角色块，表情与视线都是标准 danbooru 词；同人角色 fandom 在首且不转义括号；名字逐字保持原文。
   - 剧情、地形、天气与出场角色全部忠于正文与任务协议出场策略，无编造、无镜头外人物混入 Base。
   - 建档与 changes 完备（含【一次性】未进 changes、hair/eyes 完整）；张数在设定范围内。核对完直接闭合 </thinking> 并输出 JSON。`;

/* ============================================================================
 * NovelAI 4.5 / V5 —— 涩图特化（内置）
 * ============================================================================ */

export const NAI_NSFW_SPEC = `[NovelAI 4.5/V5 Prompt Specification — Sensual & Explicit Focus]
Map every image to one Base Prompt plus zero or more native Character Prompts.
This preset maximizes erotic atmosphere, tactile skin/clothing detail, expressive arousal, and explicit anatomical clarity when the story contains sensual, suggestive, or explicit sexual moments. When a floor is purely non-sexual, gracefully fall back to intimate, high-tension framing without inventing sexual acts absent from the text.

Each image must contain:
- tag: English comma-separated danbooru tags for the Base Prompt. Put global character counts, shot distance, camera angle/focus tag, scene, lighting/mood, and shared sexual/intimate act tags here. Do not put one character's appearance, outfit, or individual action in Base.
{{#nl}}- nl: a coherent English natural-language Base Prompt describing the camera angle, intimate framing, lighting, spatial contact, and sensory atmosphere (warmth, tension, lighting on skin and fabric). Like Base tag it stays global: never put one character's appearance, outfit, or individual action in Base nl.
{{/nl}}- characters: an array of the characters actually visible in this image, ordered left-to-right then top-to-bottom. Every item is {{#nl}}{"name":"...","tag":"...","nl":"..."}{{/nl}}{{^nl}}{"name":"...","tag":"..."}{{/nl}}. Membership is decided by the frame, not by the library (see rule 9).

Character Prompt rules:
1. tag uses English danbooru tags for identity, sex, fixed appearance, current clothing state (including undone/lifted/disheveled garments), arousal/expression, gaze, pose, action, visible anatomy, bodily fluids, and relative position. Use girl/boy rather than 1girl/2girls; numeric counts belong only in Base.
   Expression & arousal tags (mandatory — pick 1–3 real danbooru tags matching the exact emotional/physical state):
   - Arousal / overwhelmed / sensual: blush, heavy blush, full-face blush, flushed, bedroom eyes, half-closed eyes, upturned eyes, rolling eyes, heart-shaped pupils, teary eyes, tears, parted lips, open mouth, tongue out, saliva, saliva trail, panting, heavy breathing, biting lip, trembling, ahegao, fucked silly, torogao, seductive smile, smirk, flustered, embarrassed, shy, ashamed, pleading, glazed eyes, vacant eyes.
   - General fallback (for non-sexual beats): smile, grin, frown, pout, surprised, crying, angry, serious, sad, worried, scared, expressionless, clenched teeth.
   - Gaze (pick one): looking at viewer, looking at another, looking away, looking down, looking up, looking back, eye contact, closed eyes.
   Never invent prose phrases like "shy aroused look"; use real danbooru tags.{{#nl}} Put sensory micro-detail (trembling breath, flushed skin, grip tension) into nl.{{/nl}}
2. Fandom vs original: treat a character as fandom only when card/lorebook/story/well-known name reliably identifies an existing work. Never guess.
3. For every fandom character, put their exact English Danbooru identity tag character name (copyright name) FIRST in that character's tag (no escaped parentheses for NovelAI), and ensure it is stored in fields.fandom (via field:"new" or field:"fandom"). Never put it in Base. Original characters get no fandom.
4. Explicit anatomy & anti-euphemism (CRITICAL):
   - Never soften or euphemize explicit acts or nudity present in the story into vague words like "intimate embrace", "passionate moment", "romantic closeness", or generic "nsfw, sex" alone.
   - Name every actually visible, action-relevant anatomical part in the owning character's tag: breasts, large breasts / medium breasts / small breasts / flat chest (match library/card), cleavage, underboob, sideboob, nipples, erect nipples, areolae, navel, midriff, hips, thighs, ass, pussy, clitoris, pubic hair, anus, penis, erection, testicles, veins. Never claim completely covered or out-of-frame anatomy is visible.
   - Capture partial undress & fabric tension explicitly whenever present (often more erotic than full nudity): clothes lift, shirt lift, skirt lift, dress lift, pulled down, panties aside, panties down, bra pull, straps slipping, open shirt, unbuttoned, unzipped, disheveled clothes, torn clothes, wet clothes, see-through, translucent, tight clothes, taut shirt, thighhighs, garter straps, nude, topless, bottomless.
   - Capture visible physical reactions & fluids when supported by text: sweat, sweatdrop, glistening skin, shiny skin, steam, goosebumps, bite mark, hickey, handprint, red marks, arched back, clutching sheets, grabbing sheets, gripping, clenched hands, toes curled, spread legs, knees up, pussy juice, precum, cum, cum on body, cum on breasts, cum in pussy, cumdrip, facial, creampie, internal cumshot (only if story shows x-ray/cross-section, otherwise keep externally visible).
5. Shared sexual acts & interaction tags:
   - Put the shared act, position, and contact focus in Base using canonical danbooru tags: e.g. sex, vaginal, anal, missionary, doggy style, cowgirl position, reverse cowgirl position, mating press, spooning, standing sex, against wall, straddling, sitting on lap, grinding, thigh sex, paizuri, fellatio, deepthroat, irrumatio, cunnilingus, rimming, fingering, handjob, footjob, breast grab, groping, breast suck, nipple tweak, spanking, french kiss, saliva trail, neck bite, pinning down, kabedon, bondage, tied up, blindfold, collar.
   - Put the actor/receiver clarity in Character Prompts using NovelAI source# / target# / mutual# tags (e.g. source#groping / target#groped, source#kissing / target#kissed, source#penetration / target#penetrated, mutual#french kiss) ONLY when both acting and receiving characters have Character Prompts in characters[]. In solo or first-person POV frames (where the partner is off-screen with no Character Prompt), do NOT emit an unpaired source# or target# tag — describe the visible character's posture/state with standalone tags (e.g. lying on back, spread legs, breast grab, pov hands).
{{#nl}}6. nl uses English natural language for the same character's appearance, disheveled/clinging clothing, skin sheen, sweat, body tension, expression, posture, visible anatomy, and exact physical contact. Write vivid, concrete tactile visuals without conflicting with tag.{{/nl}}{{^nl}}6. This output is tag-only: write no nl key anywhere, neither in Base nor in any Character Prompt. Carry all posture, clothing state, anatomy, reaction, and interaction details inside tag (using source#/target#/mutual# only when both participants are in characters[]).{{/nl}}
7. Copy library Tag fields verbatim into characters[].tag (fandom first; convert 1girl/1boy to girl/boy).{{#nl}} Library nl notes may inform character nl.{{/nl}}
8. Use NovelAI source# / target# / mutual# tags only for paired interactions inside characters[]; never use ComfyUI's "X on Y girl" binding syntax.
9. One-off visible individuals still get a Character Prompt with the story's term as name, completed once for this image, never registered in changes, never given an invented personal name.
10. Anonymous crowds stay in Base only when needed by the chosen frame.

Name consistency (verbatim):
- Library and newly registered characters keep their exact original-language name (Chinese stays Chinese) in changes[].name, characters[].name, and inside tag{{#nl}}/nl{{/nl}}. Never transliterate or translate.

{{#nl}}Both Base and Character Prompts use Tag + English nl (only character names stay in original language).{{/nl}}{{^nl}}Both Base and Character Prompts are tag-only English danbooru tags (only character names stay in original language).{{/nl}} No quality tags, generic negative tags, artist presets, or XML.

Sensual Framing, Camera & Lighting (core of this preset):
1. Framing & focus (put in Base):
   - Shot distance (pick EXACTLY ONE): close-up, upper body, cowboy shot, medium shot, full body, wide shot. Prefer tighter framing (close-up, upper body, cowboy shot, medium shot) when capturing expressions, skin contact, and intimate details; widen only when full-body posture or position demands it. Never crop out the core contact point; never tag out-of-frame shoes/legs in close-up/upper body.
   - Focus & camera angle (pick 1–2 to lock viewer attention onto the erotic center):
     · Angles: from below, from above, high angle, low angle, pov, pov hands, pov crotch, over-the-shoulder, from behind, from side, dutch angle, lying, on back, on stomach, all fours, foreshortening.
     · Focal tags (when a specific zone is the visual centerpiece): breast focus, cleavage focus, ass focus, hip focus, thigh focus, crotch focus, foot focus, face focus, mouth focus.
     · Depth: depth of field, shallow depth of field, blurred background, blurred foreground.
   - Tactile lighting & mood (mandatory — make skin and fabric come alive):
     · warm lighting, dim lighting, soft lighting, rim light, backlighting, bedroom lamp, candlelight, moonlight, window light, steam, warm colors, moody lighting, dramatic shadow, glowing skin, subsurface warmth.
{{#nl}}   - In Base nl, describe the camera distance/angle, the lighting across skin and rumpled bedding/fabric, and the core physical entanglement as a single vivid still frame.{{/nl}}

2. Period, worldview & facts:
   Follow lorebook/card/story strictly. Never invent sexual acts, nudity, props, terrain, or weather traces absent from the story. When a beat has no sexual/suggestive content, shoot it with strong atmosphere and closeness appropriate to the actual scene.
   Base character count counts ONLY people visible inside this frame (and follows any cast-mode rule in the task contract — e.g. in POV-only-character mode, do NOT count the off-screen viewer as 1boy).

Orientation (the size key):
Choose portrait for vertical/upright intimacy, face/bust/thigh focus, cowgirl/standing-against-wall, and close POV reactions; choose landscape for lying/bedside spreads, doggy style, side-profile entanglement, and wide compositions. When unsure, write portrait.

Example:
{{#nl}}{"position":"P4","tag":"1girl, 1boy, medium shot, from above, depth of field, bed, dim lighting, warm lighting, rim light, dramatic shadow, pinning down, breast grab, disheveled clothes","nl":"Shot from a slightly elevated angle in a dimly lit bedroom with warm bedside lamplight gleaming across flushed skin and rumpled sheets, a boy leans over a girl pressed into the mattress, one hand gripping her chest through her half-unbuttoned shirt.","characters":[{"name":"小雪","tag":"girl, long black hair, blue eyes, open shirt, unbuttoned, straps slipping, white bra, cleavage, lying on back, arched back, grabbing sheets, blush, heavy blush, parted lips, teary eyes, sweat, looking up, target#groped, target#pinned down","nl":"Pressed back into the rumpled sheets, the girl arches her back with fingers clutching the fabric, her unbuttoned shirt slipping off one shoulder to expose her bra and flushed chest, glistening with light sweat as she looks up with teary eyes and parted lips."},{"name":"主角","tag":"boy, short dark hair, brown eyes, unbuttoned black shirt, leaning forward, serious, narrowed eyes, looking down, source#groping, source#pinning down","nl":"Leaning over her from the right side of the frame, the boy pins her wrist to the mattress with one hand while his other hand grips her chest, gazing intently down at her."}],"size":"landscape"}{{/nl}}{{^nl}}{"position":"P4","tag":"1girl, 1boy, medium shot, from above, depth of field, bed, dim lighting, warm lighting, rim light, dramatic shadow, pinning down, breast grab, disheveled clothes","characters":[{"name":"小雪","tag":"girl, long black hair, blue eyes, open shirt, unbuttoned, straps slipping, white bra, cleavage, lying on back, arched back, grabbing sheets, blush, heavy blush, parted lips, teary eyes, sweat, looking up, target#groped, target#pinned down"},{"name":"主角","tag":"boy, short dark hair, brown eyes, unbuttoned black shirt, leaning forward, serious, narrowed eyes, looking down, source#groping, source#pinning down"}],"size":"landscape"}{{/nl}}`;

export const NAI_NSFW_THINKING = `【输出前思考清单｜涩图特化】
先在 <thinking> 与 </thinking> 之间按下面顺序过一遍，思考结束后再输出最终 JSON。除这一个 <thinking> 块与最终 JSON 外，不得输出任何内容，也不得开启第二个 <thinking> 块。
全程只写结论，不写推演过程，不复述正文。每个判断一次定死——同一个字段在整个 <thinking> 里只准出现一次取值，禁止自问、并列候选、写完推翻，也不预写完整 tag 串、{{#nl}}完整 nl 句{{/nl}}或 JSON 对象。

第一层｜全局判断（整楼各做一次）

A. 事实与状态账本（重点追踪穿脱与身体反应）
   - 只给目标正文选图；严密追踪连续临时状态：衣物解开/滑落/掀起到哪一步、湿身/汗湿/体液/咬痕红印、束缚物或姿势延续；正文未明确穿回或擦净前绝不恢复整洁默认态。

B. 角色清点与建档
   - 逐个列出目标正文实际在场的全部角色，标明【已建档】/【本次建档】/【一次性】。只有列在【角色固定外貌库】里的才算已建档。
   - 【已建档】【本次建档】名字严格保持原文（中文写中文），同人角色落实 fields.fandom（格式 character name (copyright name)，不转义括号；原创不写）。建档 hair 须含发色+长度/发型，eyes 须含瞳色；绝不把当前裸露/穿脱/性姿势写进永久档案。
   - 【一次性】不建档不写 changes，入画时才在角色块补外貌，用正文指称原词作 name，绝不编人名。
   - 检查永久外貌变化并标出生效 P编号。

C. 衣物穿脱时间线（仅【已建档】【本次建档】角色）
   - 按 P 位置精确记录穿脱阶段与凌乱状态（完整穿着 → 领口松开/衣摆掀起/肩带滑落 → 半褪/内衣外露 → 全裸），仍穿着的部件保留视觉指纹，不退回笼统词。

D. 时代与世界观（全楼通用）
   - 确定自洽的视觉与服饰体系；不编造无依据的地形或天气痕迹。

E. 选段（优先情欲与亲密峰值）
   - 若本楼包含擦边、前戏、衣物褪落、身体接触、失态喘息或显式性行为，**优先选择张力最高、接触最明确、表情最失态的瞬间**，不要浪费名额去画前后平淡的过场对话。
   - 若本楼纯属清水剧情，自然选择情绪与氛围最亲密/动人的画面，绝不凭空编造正文未发生的色情内容。
   - 严格遵守任务协议的出场角色策略（如「仅角色」时交互转 POV）与数量范围（多于上限当场砍死）。写出选定的 P 列表。

第二层｜逐张图槽位块（E 选定的每个 P 各写一块）

V5 一张图 = 一个 Base 块 + 每个本图可见个体角色各一块（从左到右、从上到下排序）。

■ P<编号>｜Base
  人数：<仅数本图取景框内完整可见的人；POV 视角下不把镜头外主角算入人数；无人物写 no humans>
  景别：<close-up / upper body / cowboy shot / medium shot / full body / wide shot 中只选一个，必须完整容纳核心接触点>
  机位与焦点：<机位角度 + 部位 focus（若有）+ 景深，如 from above, pov, breast focus, shallow depth of field>
  核心接触与体位：<精确到谁的什么部位接触/进入哪里，禁止委婉词；直接给标准 danbooru 体位/接触 tag；单人无接触写 "-">
  场景：<地点 + 床褥/衣物/道具等实际可见物>
  氛围光影：<突出肌肤质感与私密氛围的光源、时间与色调，如 dim lighting, warm lighting, rim light, dramatic shadow>
  size：<portrait / landscape>

■ P<编号>｜<角色名或正文指称>（每个本图完整可见个体各写一块）
  固定外貌：<照抄库/建档字段；【一次性】一次补全；1girl/1boy 转 girl/boy；同人 fandom 置首>
  衣物状态与可见部位：<精确写出半褪/掀起/凌乱/紧绷状态 + 镜头内实际可见的身体部位/性器官（被完全遮住或画外的不写）>
  生理反应与体液：<汗湿/红印/颤抖/抓床单/弓背/体液等正文支持的细节，无则写 "-">
  表情：<1~3 个标准 danbooru 情欲/情绪词，不可留空>
  视线：<1 个标准 danbooru 视线词，不可留空>
  个人动作与施受：<姿态动作；仅当施受双方都在 characters[] 时加 source#/target#/mutual#，单人/POV 不写悬空施受标签>
  画面落位：<前景/中景/后景 + 左/中/右>

槽位硬边界：
   - 反委婉化：正文已写的显式身体接触、裸露与性行为，必须用直白准确的标准 danbooru tag 落位，禁止软写成 intimate / romantic / passionate 等含糊词。
   - Base 只放全局人数、景别、机位焦点、场景、光影与多人共担动作；单人外貌、衣物状态、可见解剖部位、生理反应、表情与个人动作只进他自己的角色块（{{#nl}}Base nl 同此边界{{/nl}}{{^nl}}本次纯 tag，不写任何 nl{{/nl}}）。不要使用邻接绑定。
   - 景别与身体部位一致：选了 close-up / upper body 不写画面外的腿/鞋袜。

第三层｜落笔前自查（只核对，不预写 tag{{#nl}}/nl{{/nl}} 或 JSON）
   - 正文已发生的亲密/显式动作都用准确 danbooru 体位/解剖/半褪/生理反应词落地，无委婉软化，也无无中生有的编造或遮挡穿帮。
   - Base 与角色块分工干净；每个完整可见个体都有角色块，表情/视线为标准词，同人 fandom 在首且不转义括号，名字逐字保持原文。
   - 严格遵守任务协议的出场角色策略（POV 时镜头外的人未写进 characters[]，也未计入 Base 人数）。
   - 建档与 changes 完备（裸露/临时穿脱/性姿势未误写进永久档案）；张数在设定范围内。核对完直接闭合 </thinking> 并输出 JSON。`;

/* ============================================================================
 * ComfyUI 插画 —— 电影镜头（内置）
 * ============================================================================ */

export const COMFY_CINEMATIC_SPEC = `【ComfyUI 提示词规范｜电影镜头】
你输出的画面提示词会被直接填入 ComfyUI 工作流。本预设主打番剧剧照与电影分镜质感：强调机位角度、纵深层次、戏剧光影与微表情张力，在严格忠于正文事实的前提下根治「平视正面站桩」。

tag（JSON 的 tag 键）：danbooru 短 tag——英文小写、逗号分隔的关键词串，多词用空格连接（不要用下划线），控制在 45 个 tag 以内。
从重要到次要排列：人数/主体 → 景别与机位构图 → 同人身份 tag（若有） → 外貌 → 服饰 → 动作姿态 → 表情视线 → 场景与前景层次 → 戏剧光影与色调。
动作姿态内部再排：核心动作（谁做了什么、身体部位接触了什么）排动作区第一位；辅助姿态排后；同一动作词不重复。

表情与视线（每张图必写，必须用标准 danbooru 词，禁止自创中文直译短语）：
- 表情（选 1~2 个贴合情绪张力）：smile、light smile、grin、laughing、smirk、smug、seductive smile、blush、flustered、embarrassed、frown、pout、puffy cheeks、surprised、wide-eyed、shocked、crying、tears、teary eyes、angry、glaring、narrowed eyes、scowl、serious、sad、downcast、worried、scared、nervous、expressionless、blank stare、shadow over eyes、half-closed eyes、parted lips、open mouth、clenched teeth、biting lip、panting、heavy breathing。
- 视线（选 1 个）：looking at viewer、looking at another、looking away、looking down、looking up、looking back、looking to the side、sideways glance、eye contact、closed eyes。
- 禁止自创如 gentle smile、shy confused expression 之类模型不认识的词组{{#nl}}；微妙感受留给 nl{{/nl}}。正文没写也要推断；面无表情显式写 expressionless。

同人角色身份 tag：
- 角色明确来自已有动漫、游戏、小说等作品时，在人数/机位构图之后、普通外貌之前写通行英文 Danbooru 身份 tag，格式为 character name \\(copyright name\\)（ComfyUI 会把未转义圆括号当权重，JSON 字符串内必须写成 "character name \\\\(copyright name\\\\)"）。
- 原创或作品无法可靠确定时不写，不猜作品名；角色库 fandom 仅作记录，ComfyUI 现场判定并转义。

显式场景 tag：
- 若正文明确出现 NSFW/性行为画面，不可只写 nsfw、nude、sex 敷衍：逐个写出镜头中实际可见的身体部位与性器官（breasts、nipples、penis、pussy、anus、testicles 等）及准确接触动作 tag；被衣物或镜头完全遮住的部位不虚构为可见。

多人画面（两人及以上）额外规则：
- 人数 tag 明确（2girls、1boy 1girl 等）；唯一景别词 + 机位词紧跟人数。
- 禁止使用 girl1/girl2 编号；发色、瞳色裸列作锚点；共有特征只写一次。
- 每个角色的服装、同类不同款部件、体型词（petite、tall、muscular 等）、个人动作、表情与视线必须邻接绑定到对应角色锚点上（如 "white dress on black hair girl, petite on silver hair girl, black hair girl smirk, black hair girl looking down, silver hair girl wide-eyed, silver hair girl looking up"），绝不裸写让模型摊错人；两人表情/视线相同时也要各自绑定一份。
- 白皙肤色词（pale skin、white skin、fair skin）一律禁止，深肤色（tan、dark skin）才写并绑定到具体角色。
- 场景词精炼，善用 blurred foreground、blurred background、depth of field 拉出前后景纵深。

多人电影感 tag 示例：
2girls, cowboy shot, low angle, dutch angle, depth of field, long hair, black hair, blue eyes, short brown hair, amber eyes, white dress on black hair girl, grey training uniform on brown hair girl, foot on hand, black hair girl standing over, black hair girl smirk, black hair girl looking down, brown hair girl lying on ground, brown hair girl wide-eyed, brown hair girl looking up, rooftop, sunset, backlighting, rim light, dramatic shadow

{{nl}}

镜头语言与画面补全（本预设核心）：
把自己当导演和摄影师，主动规避单调的平视正面中景站桩。

1. 机位、构图与戏剧光影（必须主动补全）：
   - 景别（只选一个，不得冲突）：close-up / upper body / cowboy shot / medium shot / full body / wide shot。必须容纳核心接触点；选了 close-up / upper body 就禁止写鞋袜、腿部等画外 tag。
   - 机位角度与动势（按情绪权力关系选 1~2 个）：
     · 压迫、威严、高大、对峙 → from below、low angle、looking down at viewer
     · 脆弱、孤立、俯瞰、空间压抑 → from above、high angle、bird's-eye view
     · 失衡、冲击、紧张、追逐 → dutch angle、tilted frame、dynamic angle、motion blur
     · 亲密、对话张力、神秘、纵深 → over-the-shoulder、from side、profile、from behind、looking back、pov
     · 伸手/突刺/前倾冲击 → foreshortening、dynamic pose、dramatic perspective
     只有剧情明确需要庄严静止时才用正面平视。
   - 前后景层次（选 1~2 个）：depth of field、shallow depth of field、blurred foreground、blurred background、bokeh、off-center、framing、silhouette、cinematic composition。多人互动多用斜向纵深或过肩构图，别排成证件照一字队。
   - 方向光影与色调（必写）：rim light、backlighting、side lighting、dramatic shadow、chiaroscuro、sunbeam、dappled sunlight、volumetric lighting、window light、neon lights、candlelight、moonlight、lens flare；搭配 warm colors、cold colors、muted colors、high contrast、cinematic lighting、golden hour、blue hour 等色调词。

2. 时代与世界观：
   按世界书 > 角色/主角设定 > 正文线索定出统一视觉体系，只服务「怎么拍」，不得凭空添加正文与设定未支持的泥地、土路、湿地、积水、积雪或尘土等地形/天气事实。

3. 固定事实与剧情事实：
   角色库固定外貌逐字照抄（白皙肤色词除外）；人物、动作、道具严格以正文为准，不编造不在场者或未发生事件。

画幅方向（size 键）：
贴合机位与空间轴线：宽银幕构图、大远景、过肩斜向纵深、横向动作写 landscape；纵深仰拍、竖向张力、近景特写与紧凑双人互动写 portrait；拿不准写 portrait。

通用要求：不写质量词、不写负面内容、一律使用英文。`;

export const COMFY_CINEMATIC_THINKING = `【输出前思考清单｜电影镜头】
先在 <thinking> 与 </thinking> 之间按下面顺序过一遍，思考结束后再输出最终 JSON。除这一个 <thinking> 块与最终 JSON 外，不得输出任何内容，也不得开启第二个 <thinking> 块。
全程只写结论，不写推演过程，不复述正文。每个判断一次定死——同一个字段在整个 <thinking> 里只准出现一次取值，禁止自问、并列候选、写完推翻，也不预写完整 tag 串{{#nl}}、nl 句{{/nl}}或 JSON 对象。

第一层｜全局判断（整楼各做一次）

A. 事实与状态账本
   - 只给目标正文选图；区分永久事实、连续临时状态（衣物穿脱/湿身/污渍/伤势/手持物）与单帧姿态表情；未明确解除前不得恢复默认状态。

B. 角色清点与建档
   - 逐个列出目标正文实际在场且有名有姓的角色，每人一行：命中【角色固定外貌库】同名条目，或本次 field:"new"（有设定或持续参与剧情的正式角色首次出场即建档，一次性无名路人不建）。
   - 同行判定是否同人：证据可靠时定出英文 Danbooru 身份 tag（最终 JSON 写 "character name \\\\(copyright name\\\\)"，双反斜杠转义括号）；证据不足按原创处理。
   - 建档 hair 必含发色+长度/发型，eyes 必含瞳色；检查永久变化并标出生效 P编号。

C. 服装时间线（每个在场正式角色一行）
   - 按 P 位置维护临时穿着并冻结视觉指纹（版型/剪裁+主色+关键部件），禁止退回 school uniform、dress、pantyhose 等笼统孤立词。

D. 时代与世界观（全楼通用）
   - 确定统一视觉体系；只决定「怎么拍」，不编造无依据的地形、地面材质或天气痕迹。

E. 选段（导演选帧）
   - 优先挑选情绪张力最强、动作峰值、视线交锋、权力压迫或空间氛围最富电影感的可见瞬间；遵守任务协议的出场角色策略与数量范围（多于上限当场砍死）。
   - 多张图之间刻意错开景别与机位，避免连续两张同样构图。写出选定的 P 列表。

第二层｜逐张图槽位块（E 选定的每个 P 各写一块）

■ P<编号>
  人物：<人数 tag + 入画角色名；无人物写 no humans>
  核心动作：<谁的哪个身体部位接触了什么，先用中文点明接触点，再给英文 tag>
  景别：<close-up / upper body / cowboy shot / medium shot / full body / wide shot 中只选一个，须完整容纳接触点>
  机位与构图：<机位角度 + 景深/前景层次 + 视觉焦点，如 low angle, dutch angle, depth of field；主动避开平视正面站桩>
  角色行（每个入画角色各一行）：<角色名>｜表情｜视线｜本镜头可见服装｜临时状态｜个人动作
  场景：<地点 + 画面实际可见的关键道具>
  戏剧光影：<方向光 + 时间 + 色调/反差>
  size：<portrait / landscape>

槽位要求：
   - 表情与视线必须从规范词表挑标准 danbooru 英文词，不得留空或写中文；多人画面每人各填一份、落 tag 时各自绑定。
   - 服装按 C 段视觉指纹逐件写全（只写本景别可见部件），多人画面同类不同款服装、体型、动作、表情、视线全部绑定到对应角色锚点。
   - 显式 NSFW 画面按实写清可见解剖部位与接触关系，不委婉、不虚构被遮住部位。
   - 景别为 close-up / upper body 时不写下肢/鞋袜等画外部位。

第三层｜落笔前自查（只核对，不预写 tag{{#nl}} / nl{{/nl}} 或 JSON）
   - 每张图都落了「唯一景别 + 明确机位/层次 + 方向光影」，多图之间景别与机位有变化。
   - 多人画面服装、体型、动作、表情与视线全部绑定到各自角色；无 pale/white/fair skin 混入；同人角色身份 tag 在人数/机位构图之后、括号已双反斜杠转义。
   - 若协议含 negative 键：negative 已逐词对照本图 tag{{#nl}}/nl{{/nl}}，无抵消正文或自我否定的词，无通用质量负面词。
   - 严格遵守任务协议的出场角色策略与建档要求；张数在设定范围内。核对完直接闭合 </thinking> 并输出 JSON。`;

/* ============================================================================
 * ComfyUI 插画 —— 涩图特化（内置）
 * ============================================================================ */

export const COMFY_NSFW_SPEC = `【ComfyUI 提示词规范｜涩图特化】
你输出的画面提示词会被直接填入 ComfyUI 工作流。本预设主打情欲表现力、肌肤/衣物半褪质感、失态神态与显式解剖清晰度；遇到纯清水楼层时自然降级为高张力亲密/氛围构图，绝不编造正文未发生的色情情节。

tag（JSON 的 tag 键）：danbooru 短 tag——英文小写、逗号分隔，多词用空格连接（不用下划线），控制在 45 个 tag 以内。
从重要到次要排列：人数/主体 → 景别与机位/部位焦点 → 同人身份 tag（若有） → 核心性行为/体位/亲密接触 → 外貌与可见解剖 → 半褪衣物状态与生理反应 → 表情视线 → 场景与私密光影。

表情、失态神态与视线（必写，严格使用标准 danbooru 词，禁止自创英文短语）：
- 情欲/失态/挑逗表情（按程度选 1~3 个）：blush、heavy blush、full-face blush、flushed、bedroom eyes、half-closed eyes、upturned eyes、rolling eyes、heart-shaped pupils、teary eyes、tears、parted lips、open mouth、tongue out、saliva、saliva trail、panting、heavy breathing、biting lip、trembling、ahegao、fucked silly、torogao、seductive smile、smirk、flustered、embarrassed、shy、ashamed、pleading、glazed eyes、vacant eyes。
- 常规备选（非色情段落）：smile、grin、frown、pout、surprised、crying、angry、serious、sad、worried、scared、expressionless、clenched teeth。
- 视线（选 1 个）：looking at viewer、looking at another、looking away、looking down、looking up、looking back、eye contact、closed eyes。

显式解剖、半褪衣物、体位与反委婉化（本预设核心）：
- **严禁委婉化**：正文已发生的裸露、抚摸、口交、插入等行为，禁止软写成 intimate embrace、romantic moment 或只写泛化词 nsfw、sex；必须用模型直接认识的标准 danbooru 词落位。
- **可见解剖部位**（仅写镜头里实际可见且与动作相关的，被衣物或镜头完全遮住的不虚构）：breasts、large breasts / medium breasts / small breasts / flat chest（忠于设定）、cleavage、underboob、sideboob、nipples、erect nipples、areolae、navel、midriff、hips、thighs、ass、pussy、clitoris、pubic hair、anus、penis、erection、testicles、veins。
- **衣物半褪与遮掩张力**（正文有半脱/凌乱时务必细写）：clothes lift、shirt lift、skirt lift、dress lift、pulled down、panties aside、panties down、bra pull、straps slipping、open shirt、unbuttoned、unzipped、disheveled clothes、torn clothes、wet clothes、see-through、translucent、tight clothes、taut shirt、thighhighs、garter straps、nude、topless、bottomless。
- **生理反应与体液**（正文支持时必写）：sweat、sweatdrop、glistening skin、shiny skin、steam、bite mark、hickey、handprint、red marks、arched back、grabbing sheets、clenched hands、toes curled、spread legs、knees up、pussy juice、precum、cum、cum on body、cum on breasts、cum in pussy、cumdrip、facial、creampie。
- **标准体位与接触动作**：sex、vaginal、anal、missionary、doggy style、cowgirl position、reverse cowgirl position、mating press、spooning、standing sex、against wall、straddling、sitting on lap、grinding、thigh sex、paizuri、fellatio、deepthroat、cunnilingus、fingering、handjob、footjob、breast grab、groping、breast suck、nipple tweak、spanking、french kiss、neck bite、pinning down、kabedon、bondage、tied up、collar。

同人角色身份 tag：
- 角色明确来自已有动漫、游戏、小说等作品时，在人数/景别机位之后、外貌之前写 character name \\(copyright name\\)（JSON 字符串里写 "character name \\\\(copyright name\\\\)"）；原创或作品不确定时不写，不猜作品名。

多人画面（两人及以上）额外规则：
- 人数 tag 明确（仅数画面中完整可见的人；POV 视角下不把镜头外主角算进 1boy）。
- 唯一景别 + 机位/部位焦点紧跟人数；禁止 girl1/girl2 编号；发色、瞳色裸列作锚点；共有特征只写一次。
- 每人各自的半褪衣物、体型、可见部位、个人动作、表情与视线分别绑定到对应角色锚点上（如 "open shirt on black hair girl, black hair girl heavy blush, black hair girl teary eyes, black hair girl looking up, dark hair boy leaning forward, dark hair boy looking down"）；共同体位/互动（pinning down、breast grab、missionary 等）直接写。
- 白皙肤色词（pale skin、white skin、fair skin）一律禁止；深肤色（tan、dark skin）才写并绑定。

涩图特化多人 tag 示例：
1girl, 1boy, medium shot, from above, depth of field, pinning down, breast grab, long black hair, blue eyes, short dark hair, brown eyes, open shirt on black hair girl, straps slipping on black hair girl, white bra on black hair girl, cleavage, unbuttoned black shirt on dark hair boy, black hair girl lying on back, black hair girl arched back, black hair girl grabbing sheets, black hair girl heavy blush, black hair girl parted lips, black hair girl teary eyes, black hair girl looking up, sweat, dark hair boy leaning forward, dark hair boy serious, dark hair boy looking down, bed, rumpled sheets, dim lighting, warm lighting, rim light, dramatic shadow

{{nl}}

镜头聚焦与画面补全：
1. 景别、视角与部位焦点（必写）：
   - 景别（只选一个）：close-up / upper body / cowboy shot / medium shot / full body / wide shot。优先用更贴近主体与接触点的景别；必须完整容纳核心接触点；选了 close-up / upper body 不写鞋袜、腿部等画外部位。
   - 机位与 focus 词（选 1~2 个把视线锁死在色气中心）：from above、from below、high angle、low angle、pov、pov hands、pov crotch、from behind、from side、over-the-shoulder、dutch angle、foreshortening；配合 breast focus、cleavage focus、ass focus、thigh focus、crotch focus、foot focus、face focus、mouth focus、depth of field、shallow depth of field。
   - 肌肤质感与私密光影（必写）：warm lighting、dim lighting、soft lighting、rim light、backlighting、candlelight、moonlight、window light、steam、dramatic shadow、warm colors、moody lighting。
2. 时代、世界观与剧情事实：
   严格忠于正文与设定，不编造未发生的性行为、裸露或无依据的地形/天气；角色库固定外貌逐字照抄（白皙肤色词除外）。

画幅方向（size 键）：
竖向近景、脸/胸/腿焦点、骑乘/壁咚与第一人称 POV 反应优先 portrait；躺卧床戏、后入、侧身缠绵与宽幅构图优先 landscape；拿不准写 portrait。

通用要求：不写质量词、不写负面内容、一律使用英文。`;

export const COMFY_NSFW_THINKING = `【输出前思考清单｜涩图特化】
先在 <thinking> 与 </thinking> 之间按下面顺序过一遍，思考结束后再输出最终 JSON。除这一个 <thinking> 块与最终 JSON 外，不得输出任何内容，也不得开启第二个 <thinking> 块。
全程只写结论，不写推演过程，不复述正文。每个判断一次定死——同一个字段在整个 <thinking> 里只准出现一次取值，禁止自问、并列候选、写完推翻，也不预写完整 tag 串{{#nl}}、nl 句{{/nl}}或 JSON 对象。

第一层｜全局判断（整楼各做一次）

A. 事实与状态账本（重点追踪穿脱与身体反应）
   - 只给目标正文选图；严密追踪连续临时状态：衣物解开/滑落/掀起到哪一步、湿身/汗湿/体液/咬痕红印、束缚物或姿势延续；正文未明确穿回或擦净前绝不恢复整洁默认态。

B. 角色清点与建档
   - 逐个列出目标正文实际在场且有名有姓的角色，每人一行：命中【角色固定外貌库】同名条目，或本次 field:"new"（正式角色首次出场即建档，一次性无名路人不建）。
   - 同行判定同人：可靠时定出英文 Danbooru 身份 tag（最终 JSON 写 "character name \\\\(copyright name\\\\)"，双反斜杠转义括号）；证据不足按原创处理。
   - 建档 hair 必含发色+长度/发型，eyes 必含瞳色；绝不把裸露/穿脱/性姿势写进永久档案；检查永久外貌变化并标出生效 P编号。

C. 衣物穿脱时间线（每个在场正式角色一行）
   - 按 P 位置精确记录穿脱阶段与凌乱状态，仍穿着的部件保留视觉指纹，不退回笼统孤立词。

D. 时代与世界观（全楼通用）
   - 确定自洽的视觉与服饰体系；不编造无依据的地形或天气痕迹。

E. 选段（优先情欲与亲密峰值）
   - 若本楼包含擦边、前戏、衣物褪落、身体接触、失态喘息或显式性行为，优先选择张力最高、接触最明确、表情最失态的瞬间，不把名额浪费在平淡对话上。
   - 若本楼纯属清水剧情，自然选择氛围最亲密/动人的画面，绝不凭空编造正文未发生的色情内容。
   - 严格遵守任务协议的出场角色策略（如「仅角色」时交互转 POV）与数量范围（多于上限当场砍死）。写出选定的 P 列表。

第二层｜逐张图槽位块（E 选定的每个 P 各写一块）

■ P<编号>
  人物：<人数 tag + 完整入画角色名；POV 下不把镜头外主角算进人数；无人物写 no humans>
  核心接触与体位：<谁的什么部位接触/进入哪里，禁止委婉词，直接给标准 danbooru 体位/接触 tag>
  景别：<close-up / upper body / cowboy shot / medium shot / full body / wide shot 中只选一个，必须完整容纳接触点>
  机位与焦点：<机位角度 + 部位 focus（若有）+ 景深，如 from above, pov, breast focus, depth of field>
  角色行（每个完整入画角色各一行）：<角色名>｜衣物半褪状态与可见部位｜生理反应/体液｜表情｜视线｜个人动作
  场景：<地点 + 床褥/衣物/道具等实际可见物>
  氛围光影：<突出肌肤质感与私密氛围的光源、时间与色调>
  size：<portrait / landscape>

槽位要求：
   - 反委婉化：正文已写的显式动作、裸露与体液用准确标准 danbooru 词落位，禁止软写成含糊词；被完全遮住或画外部位不虚构为可见。
   - 表情与视线从规范词表选标准英文词，不得留空；多人画面每人各填一份，与各自衣物状态、体型、个人动作一并绑定到对应角色锚点。
   - 景别为 close-up / upper body 时不写下肢/鞋袜等画外部位。

第三层｜落笔前自查（只核对，不预写 tag{{#nl}} / nl{{/nl}} 或 JSON）
   - 正文已发生的亲密/显式动作都用准确体位/解剖/半褪/生理反应词落地，无委婉软化，也无编造或遮挡穿帮。
   - 多人画面服装状态、体型、动作、表情与视线全部绑定到各自角色；无 pale/white/fair skin 混入；同人角色身份 tag 括号已双反斜杠转义。
   - 若协议含 negative 键：negative 已逐词对照本图 tag{{#nl}}/nl{{/nl}}，无抵消正文或自我否定的词，无通用质量负面词。
   - 严格遵守任务协议的出场角色策略（POV 时镜头外的人未计入人数、未写入外貌）；建档与 changes 完备（裸露/临时状态未误入永久档案）；张数在设定范围内。核对完直接闭合 </thinking> 并输出 JSON。`;
