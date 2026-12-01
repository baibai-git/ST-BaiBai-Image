import { bytesToBase64, utf8ToBase64 } from '@/base64';
import { deleteUploadedFile, uploadBase64File } from '@/floor/upload';
import { randomUuid } from '@/randomUuid';
import type { NaiPreciseRef, NaiPreciseRefData, NaiPreciseRefType } from '@/state/settings';

/**
 * 精准参考(Precise Reference)的参考图存储层。
 *
 * 与 vibeStore 同构:
 * - extension_settings 只留轻量的索引元数据(NaiPreciseRef),不放原图与缩略图 base64;
 * - 大图正文(NaiPreciseRefData)和缩略图落在 ST /api/files/upload,上传失败时回落浏览器 IndexedDB;
 * - 支持虚拟路径 `avatar:<filename>`:出图时直接从 ST `/characters/<filename>` 读取当前角色卡封面原图,
 *   不复制文件、换封面自动跟随、删除无残留;
 * - 强度/忠实度校验集中在这里,避免设置反序列化和面板输入各写一套夹紧逻辑。
 */

const FETCH_TIMEOUT_MS = 20_000;
const LOCAL_DB_NAME = 'baibai_image_precise_refs';
const LOCAL_DB_VERSION = 1;
const LOCAL_STORE_NAME = 'precise_refs';
const LOCAL_PATH_PREFIX = 'idb:';
export const CARD_AVATAR_PATH_PREFIX = 'avatar:';

/** 构造指向 ST 角色卡封面原图的虚拟 dataPath(不复制文件)。 */
export function cardAvatarRefPath(avatar: string): string {
  return `${CARD_AVATAR_PATH_PREFIX}${avatar}`;
}

/** 构造 ST 角色卡封面的浏览器访问 URL(供缩略图展示与出图拉取)。 */
export function cardAvatarUrl(avatar: string): string {
  return `/characters/${encodeURIComponent(avatar)}`;
}

export const DEFAULT_PRECISE_REF_STRENGTH = 1;
export const DEFAULT_PRECISE_REF_FIDELITY = 1;
export const PRECISE_REF_MAX_STRENGTH_V5 = 5;
export const PRECISE_REF_MAX_STRENGTH_V45 = 1;
export const PRECISE_REF_MAX_COUNT = 16;

let localDbPromise: Promise<IDBDatabase> | null = null;

function openLocalDb(): Promise<IDBDatabase> {
  if (localDbPromise) return localDbPromise;
  localDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_DB_NAME, LOCAL_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_STORE_NAME)) db.createObjectStore(LOCAL_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('打开精准参考本地存储失败'));
    request.onblocked = () => reject(new Error('精准参考本地存储被其他页面占用'));
  });
  return localDbPromise;
}

async function writeLocalData(key: string, data: NaiPreciseRefData): Promise<string> {
  const db = await openLocalDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(LOCAL_STORE_NAME, 'readwrite').objectStore(LOCAL_STORE_NAME).put(data, key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('写入精准参考本地存储失败'));
  });
  return `${LOCAL_PATH_PREFIX}${key}`;
}

async function readLocalData(path: string): Promise<NaiPreciseRefData> {
  const db = await openLocalDb();
  const key = path.slice(LOCAL_PATH_PREFIX.length);
  return new Promise((resolve, reject) => {
    const request = db.transaction(LOCAL_STORE_NAME, 'readonly').objectStore(LOCAL_STORE_NAME).get(key);
    request.onsuccess = () => {
      const data = request.result as NaiPreciseRefData | undefined;
      if (data) resolve(data);
      else reject(new Error('精准参考本地数据不存在'));
    };
    request.onerror = () => reject(request.error ?? new Error('读取精准参考本地存储失败'));
  });
}

async function deleteLocalData(path: string): Promise<void> {
  const db = await openLocalDb();
  const key = path.slice(LOCAL_PATH_PREFIX.length);
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(LOCAL_STORE_NAME, 'readwrite').objectStore(LOCAL_STORE_NAME).delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('删除精准参考本地数据失败'));
  });
}

function safeFileKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function storageFileName(path?: string, key = ''): string {
  const current = path?.split('/').pop();
  return current || `bbi-pref-${safeFileKey(key) || randomUuid()}.json`;
}

function thumbnailFileName(dataUrl: string, path?: string, key = ''): string {
  const current = path?.split('/').pop();
  if (current) return current;
  const format = dataUrl.match(/^data:image\/([^;,]+)/i)?.[1]?.toLowerCase();
  const extension = format === 'jpeg' ? 'jpg' : format || 'jpg';
  return `bbi-pref-thumb-${safeFileKey(key) || randomUuid()}.${extension}`;
}

function dataUrlBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
}

/**
 * 精准参考强度:夹到 [0, max],默认上界 5(V5 上限;V4.5 发请求时另按 1 夹紧,不改库里的原值)。
 * 与 clampVibeStrength 同口径:null / '' / 布尔等一律回落默认值,绝不静默变 0。
 */
export function clampPreciseRefStrength(
  raw: unknown,
  def = DEFAULT_PRECISE_REF_STRENGTH,
  max = PRECISE_REF_MAX_STRENGTH_V5,
): number {
  const value =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : NaN;
  return Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : def;
}

/** V4.5 忠实度(0–1,默认 1);V5 忽略此值(发请求时固定传 secondary_strength = 0)。 */
export function clampPreciseRefFidelity(
  raw: unknown,
  def = DEFAULT_PRECISE_REF_FIDELITY,
): number {
  const value =
    typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : NaN;
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : def;
}

const VALID_REF_TYPES = new Set<NaiPreciseRefType>([
  'character&style',
  'character',
  'style',
  'costume',
]);

export function normalizePreciseRefType(raw: unknown): NaiPreciseRefType {
  return typeof raw === 'string' && VALID_REF_TYPES.has(raw as NaiPreciseRefType)
    ? (raw as NaiPreciseRefType)
    : 'character&style';
}

export function preciseRefMetaFromData(
  id: string,
  name: string,
  dataPath: string,
  thumbnailPath: string,
  opts: Partial<
    Pick<
      NaiPreciseRef,
      'enabled' | 'refType' | 'preferSameOutfit' | 'strength' | 'fidelity' | 'matchName' | 'group'
    >
  > = {},
): NaiPreciseRef {
  return {
    id,
    name,
    dataPath,
    thumbnailPath,
    enabled: typeof opts.enabled === 'boolean' ? opts.enabled : true,
    refType: normalizePreciseRefType(opts.refType),
    preferSameOutfit: typeof opts.preferSameOutfit === 'boolean' ? opts.preferSameOutfit : true,
    strength: clampPreciseRefStrength(opts.strength),
    fidelity: clampPreciseRefFidelity(opts.fidelity),
    matchName: typeof opts.matchName === 'string' ? opts.matchName.trim() : '',
    group: typeof opts.group === 'string' ? opts.group.trim() : '',
  };
}

export async function savePreciseRefData(
  data: NaiPreciseRefData,
  currentPath = '',
  key = '',
): Promise<string> {
  const json = JSON.stringify(data);
  return uploadBase64File(storageFileName(currentPath, key), utf8ToBase64(json));
}

export async function savePreciseRefFiles(
  data: NaiPreciseRefData,
  current: Pick<NaiPreciseRef, 'dataPath' | 'thumbnailPath'> | null = null,
  key = '',
): Promise<{ dataPath: string; thumbnailPath: string }> {
  const localKey = current?.dataPath.startsWith(LOCAL_PATH_PREFIX)
    ? current.dataPath.slice(LOCAL_PATH_PREFIX.length)
    : safeFileKey(key) || randomUuid();
  if (current?.dataPath.startsWith(LOCAL_PATH_PREFIX)) {
    return { dataPath: await writeLocalData(localKey, data), thumbnailPath: current.thumbnailPath };
  }
  try {
    return await saveServerPreciseRefFiles(data, current, localKey);
  } catch (error) {
    if (current) throw error;
    console.warn('[柏宝绘] 精准参考写入 ST 文件存储失败，回退浏览器 IndexedDB:', error);
    return { dataPath: await writeLocalData(localKey, data), thumbnailPath: '' };
  }
}

async function saveServerPreciseRefFiles(
  data: NaiPreciseRefData,
  current: Pick<NaiPreciseRef, 'dataPath' | 'thumbnailPath'> | null,
  key: string,
): Promise<{ dataPath: string; thumbnailPath: string }> {
  const dataPath = await savePreciseRefData(data, current?.dataPath, key);
  if (current?.thumbnailPath) return { dataPath, thumbnailPath: current.thumbnailPath };
  if (!data.thumbnail) return { dataPath, thumbnailPath: current?.thumbnailPath ?? '' };
  try {
    const thumbnailPath = await uploadBase64File(
      thumbnailFileName(data.thumbnail, current?.thumbnailPath, key),
      dataUrlBase64(data.thumbnail),
    );
    return { dataPath, thumbnailPath };
  } catch (error) {
    if (!current?.dataPath) await deleteUploadedFile(dataPath).catch(() => {});
    throw error;
  }
}

export async function loadPreciseRefData(
  ref: Pick<NaiPreciseRef, 'dataPath' | 'name'>,
): Promise<NaiPreciseRefData> {
  if (!ref.dataPath) throw new Error(`精准参考「${ref.name}」缺少数据文件`);
  if (ref.dataPath.startsWith(LOCAL_PATH_PREFIX)) return readLocalData(ref.dataPath);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    if (ref.dataPath.startsWith(CARD_AVATAR_PATH_PREFIX)) {
      const avatar = ref.dataPath.slice(CARD_AVATAR_PATH_PREFIX.length);
      if (!avatar) throw new Error(`角色卡封面「${ref.name}」缺少头像路径`);
      const response = await fetch(cardAvatarUrl(avatar), { signal: controller.signal });
      if (!response.ok) throw new Error(`读取角色卡封面「${ref.name}」失败 (${response.status})`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length) throw new Error(`角色卡封面「${ref.name}」为空`);
      return { image: bytesToBase64(bytes), thumbnail: '' };
    }
    const response = await fetch(ref.dataPath, { signal: controller.signal });
    if (!response.ok) throw new Error(`读取精准参考「${ref.name}」失败 (${response.status})`);
    const data = (await response.json()) as Partial<NaiPreciseRefData>;
    if (!data || typeof data !== 'object' || typeof data.image !== 'string' || !data.image) {
      throw new Error(`精准参考「${ref.name}」数据格式无效`);
    }
    return {
      image: data.image,
      thumbnail: typeof data.thumbnail === 'string' ? data.thumbnail : '',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function deletePreciseRefData(
  ref: Pick<NaiPreciseRef, 'dataPath' | 'thumbnailPath'>,
): Promise<void> {
  if (ref.dataPath.startsWith(CARD_AVATAR_PATH_PREFIX)) return;
  let firstError: unknown = null;
  for (const path of [ref.dataPath, ref.thumbnailPath]) {
    if (!path) continue;
    try {
      if (path.startsWith(LOCAL_PATH_PREFIX)) await deleteLocalData(path);
      else await deleteUploadedFile(path);
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError) throw firstError;
}
