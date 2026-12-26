import type { DbRow, LinkMeta } from '@/platform/types';
import type { FontMeta, FontVariationAxis } from '@/lib/fontRender';
import type {
  Board,
  BoardCamera,
  BoardKind,
  Facet,
  FontCardOptions,
  FontFile,
  Frame,
  Item,
  ItemKind,
  SwatchColor,
  ItemStatus,
  InkStroke,
  InkTool,
  ItemTerm,
  ManualConnection,
  Notebook,
  PaletteEntry,
  Placement,
  Series,
  SeriesPart,
  SeriesTemplate,
  Term,
  TermVia,
} from '@/state/types';

function asString(v: DbRow[string]): string {
  return v === null ? '' : String(v);
}
function asNullableString(v: DbRow[string]): string | null {
  return v === null || v === undefined ? null : String(v);
}
function asNullableNumber(v: DbRow[string]): number | null {
  return v === null || v === undefined ? null : Number(v);
}
function asJson<T>(v: DbRow[string]): T | null {
  if (v === null || v === undefined || v === '') return null;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return null;
  }
}

/** Maps one row from `SELECT * FROM items` (or an equivalent column set) into an `Item`. */
export function rowToItem(row: DbRow): Item {
  return {
    id: asString(row.id),
    kind: asString(row.kind) as ItemKind,
    title: asString(row.title),
    filePath: asNullableString(row.file_path),
    fileName: asNullableString(row.file_name),
    fileHash: asNullableString(row.file_hash),
    fileSize: asNullableNumber(row.file_size),
    mime: asNullableString(row.mime),
    width: asNullableNumber(row.width),
    height: asNullableNumber(row.height),
    artist: asNullableString(row.artist),
    sourceUrl: asNullableString(row.source_url),
    why: asNullableString(row.why),
    palette: asJson<PaletteEntry[]>(row.palette),
    colorFamilies: asJson<string[]>(row.color_families),
    phash: asNullableString(row.phash),
    favorite: Number(row.favorite) === 1,
    sortedAt: asNullableString(row.sorted_at),
    viewedAt: asNullableString(row.viewed_at),
    status: asString(row.status) as ItemStatus,
    derivedV: Number(row.derived_v ?? 0),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asNullableString(row.deleted_at),
    body: asJson<unknown>(row.body),
    bodyText: asNullableString(row.body_text),
    swatchColors: asJson<SwatchColor[]>(row.swatch_colors),
    description: asJson<unknown>(row.description),
    descriptionText: asNullableString(row.description_text),
    thumbV: Number(row.thumb_v ?? 0),
    color: asNullableString(row.color),
    originBoardId: asNullableString(row.origin_board_id),
    partId: asNullableString(row.part_id),
    notebookId: asNullableString(row.notebook_id),
    pageSort: asNullableNumber(row.page_sort),
    icon: asNullableString(row.icon),
    durationMs: asNullableNumber(row.duration_ms),
    posterMs: asNullableNumber(row.poster_ms),
    pageCount: asNullableNumber(row.page_count),
    coverPage: asNullableNumber(row.cover_page),
    fontMeta: asJson<FontMeta>(row.font_meta),
    url: asNullableString(row.url),
    coverPath: asNullableString(row.cover_path),
    linkMeta: asJson<LinkMeta>(row.link_meta),
    fontFamilyKey: asNullableString(row.font_family_key),
    fontCard: asJson<FontCardOptions>(row.font_card),
    fontCollection: asJson<{ ids: string[] }>(row.font_collection),
  };
}

/** Maps one row from `SELECT * FROM placements`. */
export function rowToPlacement(row: DbRow): Placement {
  return {
    boardId: asString(row.board_id),
    itemId: asString(row.item_id),
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    z: Number(row.z ?? 0),
    frameId: asNullableString(row.frame_id),
    cropX: row.crop_x == null ? null : Number(row.crop_x),
    cropY: row.crop_y == null ? null : Number(row.crop_y),
    parentId: asNullableString(row.parent_id),
    addedAt: asString(row.added_at),
  };
}

/** Maps one row from `SELECT * FROM frames`. */
export function rowToFrame(row: DbRow): Frame {
  return {
    id: asString(row.id),
    boardId: asString(row.board_id),
    title: asString(row.title),
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    z: Number(row.z ?? 0),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

/** Maps one row from `SELECT * FROM terms`. */
export function rowToTerm(row: DbRow): Term {
  return {
    id: asString(row.id),
    facet: asString(row.facet) as Facet,
    name: asString(row.name),
    nameNorm: asString(row.name_norm),
    aiHint: asNullableString(row.ai_hint),
    sort: Number(row.sort ?? 0),
    createdAt: asString(row.created_at),
  };
}

/** Maps one row from `SELECT * FROM item_terms`. */
export function rowToItemTerm(row: DbRow): ItemTerm {
  return {
    itemId: asString(row.item_id),
    termId: asString(row.term_id),
    via: asString(row.via) as TermVia,
    addedAt: asString(row.added_at),
  };
}

/** Maps one row from `SELECT * FROM boards`. */
export function rowToBoard(row: DbRow): Board {
  return {
    id: asString(row.id),
    kind: asString(row.kind) as BoardKind,
    name: asString(row.name),
    sourceFilter: asJson<unknown>(row.source_filter),
    settings: asJson<Record<string, unknown>>(row.settings),
    camera: asJson<BoardCamera>(row.camera),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asNullableString(row.deleted_at),
  };
}

/** Maps one row from `SELECT * FROM manual_connections`. */
export function rowToManualConnection(row: DbRow): ManualConnection {
  return {
    id: asString(row.id),
    fromId: asString(row.from_id),
    toId: asString(row.to_id),
    label: asNullableString(row.label),
    createdAt: asString(row.created_at),
  };
}

/** Maps one row from `SELECT * FROM font_files`. */
export function rowToFontFile(row: DbRow): FontFile {
  return {
    id: asString(row.id),
    itemId: asString(row.item_id),
    filePath: asString(row.file_path),
    fileName: asString(row.file_name),
    fileHash: asString(row.file_hash),
    fileSize: asNullableNumber(row.file_size),
    mime: asNullableString(row.mime),
    styleName: asString(row.style_name ?? ''),
    weight: Number(row.weight ?? 400),
    italic: Number(row.italic ?? 0) === 1,
    axes: asJson<FontVariationAxis[]>(row.axes),
    instances: asJson<Record<string, Record<string, number>>>(row.instances),
    sort: Number(row.sort ?? 0),
    status: asString(row.status ?? 'pending'),
    createdAt: asString(row.created_at),
    deletedAt: asNullableString(row.deleted_at),
  };
}

export function rowToSeries(row: DbRow): Series {
  return {
    id: asString(row.id),
    name: asString(row.name),
    topic: asString(row.topic),
    creator: asString(row.creator),
    template: asJson<SeriesTemplate>(row.template) ?? {
      id: '',
      name: '',
      partName: '',
      canBeDone: false,
      fields: [],
    },
    termIds: asJson<string[]>(row.term_ids) ?? [],
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asNullableString(row.deleted_at),
  };
}

export function rowToSeriesPart(row: DbRow): SeriesPart {
  return {
    id: asString(row.id),
    seriesId: asString(row.series_id),
    sort: Number(row.sort ?? 0),
    title: asString(row.title),
    done: Number(row.done ?? 0) === 1,
    notes: asJson<Record<string, string>>(row.notes) ?? {},
    createdAt: asString(row.created_at),
  };
}

export function rowToNotebook(row: DbRow): Notebook {
  return {
    id: asString(row.id),
    name: asString(row.name),
    color: asString(row.color),
    icon: asNullableString(row.icon),
    coverId: asNullableString(row.cover_id),
    sort: Number(row.sort ?? 0),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asNullableString(row.deleted_at),
  };
}

export function rowToInk(row: DbRow): InkStroke {
  return {
    id: asString(row.id),
    boardId: asString(row.board_id),
    tool: asString(row.tool) as InkTool,
    color: asString(row.color),
    width: Number(row.width),
    points: asJson<number[]>(row.points) ?? [],
    createdAt: asString(row.created_at),
  };
}
