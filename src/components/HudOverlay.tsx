import React from 'react';
import {
  BookOpen,
  Camera,
  Check,
  CloudFog,
  CloudRain,
  Compass,
  Download,
  Eraser,
  FastForward,
  FolderOpen,
  Footprints,
  Hammer,
  MoreHorizontal,
  Music2,
  Pencil,
  Plus,
  Redo2,
  Share2,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ALMANAC_ENTRIES,
  type AlmanacCategory,
  type AlmanacEntry,
} from '../game/almanac';
import { MAX_BRUSH_LENGTH, type BrushGrowthMode } from '../game/brushRun';
import type { SavedTownEntry } from '../game/townLibrary';
import {
  CANONICAL_PALETTE_IDS,
  PALETTE_CATALOG,
  normalizePaletteId,
  type PaletteId,
  type ToolMode,
} from '../game/types';
import type { GrowthStateSnapshot } from '../scene/JiangnanEngine';
import type { BuildEnvironmentSettings } from '../render/environmentSettings';
import {
  SUN_ELEVATION_MAX_DEG,
  SUN_ELEVATION_MIN_DEG,
  TIME_OF_DAY_PRESETS,
  getTimeOfDayState,
} from '../render/environmentSettings';

const ALMANAC_CATEGORY_LABEL: Record<AlmanacCategory, string> = {
  water: '临水',
  house: '民居',
  bridge: '桥巷',
  landmark: '胜景',
};

const BRUSH_MODE_LABELS: Record<BrushGrowthMode, { label: string; next: BrushGrowthMode }> = {
  line: { label: '连排', next: 'stack' },
  stack: { label: '叠层', next: 'area' },
  area: { label: '片区', next: 'line' },
};

interface WeatherPreset {
  id: string;
  name: string;
  hint: string;
  settings: Partial<BuildEnvironmentSettings>;
}

const WEATHER_PRESETS: WeatherPreset[] = [
  { id: 'clear', name: '晴岚', hint: '天朗云淡，水面清澄', settings: { rainIntensity: 0, fogIntensity: 0.12, windStrength: 0.22 } },
  { id: 'drizzle', name: '烟雨', hint: '斜风细雨，水面点点', settings: { rainIntensity: 0.32, fogIntensity: 0.36, windStrength: 0.3 } },
  { id: 'storm', name: '骤雨', hint: '急雨压城，浪涌风啸', settings: { rainIntensity: 0.92, fogIntensity: 0.3, windStrength: 0.82 } },
  { id: 'mist', name: '晨雾', hint: '薄雾轻笼，烟波浩渺', settings: { rainIntensity: 0.02, fogIntensity: 0.86, windStrength: 0.12 } },
];

function matchesPreset(env: BuildEnvironmentSettings, preset: WeatherPreset): boolean {
  return Object.entries(preset.settings).every(
    ([key, value]) => Math.abs((env[key as keyof BuildEnvironmentSettings] as number) - (value as number)) < 0.015,
  );
}

export function describeWeather(env: BuildEnvironmentSettings): string {
  const rain = env.rainIntensity;
  const fog = env.fogIntensity;
  const sky = rain < 0.03 ? (fog > 0.6 ? '雾' : env.lightIntensity > 0.6 ? '晴' : '阴') : rain < 0.3 ? '细雨' : rain < 0.65 ? '烟雨' : '骤雨';
  const mist = fog < 0.15 ? '' : fog < 0.5 ? '薄雾' : '浓雾';
  const wind = env.windStrength < 0.2 ? '微风' : env.windStrength < 0.55 ? '和风' : '劲风';
  return [sky, sky === '雾' ? '' : mist, wind].filter(Boolean).join(' · ');
}

export interface HudOverlayProps {
  palette: PaletteId;
  toolMode: ToolMode;
  brushLength: number;
  brushMode: BrushGrowthMode;
  muted: boolean;
  musicEnabled: boolean;
  photoMode: boolean;
  flyMode: boolean;
  showPhotoHint: boolean;
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  fileNotice: { message: string; isError: boolean } | null;
  environmentSettings: BuildEnvironmentSettings;
  ambienceVolume: number;
  almanacUnlockedIds: string[];
  almanacToast: AlmanacEntry | null;
  libraryEntries: SavedTownEntry[];
  currentLibraryId: string | null;
  growthState: GrowthStateSnapshot;
  onAmbienceVolumeChange: (volume: number) => void;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onBrushLengthChange: (length: number) => void;
  onBrushModeChange: (mode: BrushGrowthMode) => void;
  onEnvironmentSettingsChange: (update: Partial<BuildEnvironmentSettings>) => void;
  onToggleMute: () => void;
  onToggleMusic: () => void;
  onToggleFlyMode: () => void;
  onExitFlyMode: () => void;
  onEnterPhotoMode: () => void;
  onExitPhotoMode: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRandomIsland: () => void;
  onSkipGrowth: () => void;
  onClearIsland: () => void;
  onSaveIsland: () => void;
  onLoadIslandFile: (file: File) => void | Promise<void>;
  onShareLink: () => void | Promise<void>;
  onSaveAsNewTown: () => void;
  onOpenLibraryTown: (id: string) => void;
  onRenameLibraryTown: (id: string, name: string) => void;
  onDeleteLibraryTown: (id: string) => void;
  onTryAlmanacRecipe: (entryId: string, name: string) => void;
  onDismissAlmanacToast: () => void;
  onUiTap?: (variant?: 'default' | 'preset') => void;
}

type ActiveDrawer = 'none' | 'environment' | 'almanac' | 'library';

const TIPS_SEEN_KEY = 'pocket_jiangnan_tips_seen_v1';

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // 存储不可用时仅在本次会话内生效
  }
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  palette,
  toolMode,
  brushLength,
  brushMode,
  muted,
  musicEnabled,
  photoMode,
  flyMode,
  showPhotoHint,
  blockCount,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  fileNotice,
  environmentSettings,
  ambienceVolume,
  almanacUnlockedIds,
  almanacToast,
  libraryEntries,
  currentLibraryId,
  growthState,
  onAmbienceVolumeChange,
  onSelectPalette,
  onSelectToolMode,
  onBrushLengthChange,
  onBrushModeChange,
  onEnvironmentSettingsChange,
  onToggleMute,
  onToggleMusic,
  onToggleFlyMode,
  onExitFlyMode,
  onEnterPhotoMode,
  onExitPhotoMode,
  onUndo,
  onRedo,
  onRandomIsland,
  onSkipGrowth,
  onClearIsland,
  onSaveIsland,
  onLoadIslandFile,
  onShareLink,
  onSaveAsNewTown,
  onOpenLibraryTown,
  onRenameLibraryTown,
  onDeleteLibraryTown,
  onTryAlmanacRecipe,
  onDismissAlmanacToast,
  onUiTap,
}) => {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [activeDrawer, setActiveDrawer] = React.useState<ActiveDrawer>('none');
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);
  const [editingTownId, setEditingTownId] = React.useState<string | null>(null);
  const [editingTownName, setEditingTownName] = React.useState('');
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);
  const [showTips, setShowTips] = React.useState(() => !readFlag(TIPS_SEEN_KEY));
  const moreMenuRef = React.useRef<HTMLDivElement>(null);

  const dismissTips = React.useCallback(() => {
    setShowTips(false);
    writeFlag(TIPS_SEEN_KEY);
  }, []);

  // 首次进入的操作提示：落第一块或 9 秒后自动收起
  React.useEffect(() => {
    if (!showTips) return;
    const timer = window.setTimeout(dismissTips, 9000);
    return () => window.clearTimeout(timer);
  }, [showTips, dismissTips]);

  // 玩家亲手落/拆第一块（撤销栈增长）即视为已上手
  React.useEffect(() => {
    if (showTips && undoCount > 0) dismissTips();
  }, [undoCount, showTips, dismissTips]);

  // 点击菜单外部关闭「更多」菜单
  React.useEffect(() => {
    if (!moreMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setMoreMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [moreMenuOpen]);

  // Esc 优先收起弹出菜单与抽屉
  React.useEffect(() => {
    if (!moreMenuOpen && activeDrawer === 'none') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      setMoreMenuOpen(false);
      setActiveDrawer('none');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreMenuOpen, activeDrawer]);

  React.useEffect(() => {
    if (activeDrawer !== 'library') setConfirmDeleteId(null);
  }, [activeDrawer]);

  const environmentPanelOpen = activeDrawer === 'environment';
  const almanacOpen = activeDrawer === 'almanac';
  const libraryOpen = activeDrawer === 'library';

  const toggleDrawer = (drawer: Exclude<ActiveDrawer, 'none'>) => {
    onUiTap?.('default');
    setMoreMenuOpen(false);
    setActiveDrawer((cur) => (cur === drawer ? 'none' : drawer));
  };

  const activePaletteId = normalizePaletteId(palette);
  const activePaletteSpec = PALETTE_CATALOG[activePaletteId];
  const timeOfDay = getTimeOfDayState(environmentSettings.timeOfDay);
  const isNight = timeOfDay.nightFactor > 0.55;
  const unlockedSet = React.useMemo(() => new Set(almanacUnlockedIds), [almanacUnlockedIds]);

  const surface = isNight ? 'zen-surface-night' : 'zen-surface';
  const mutedText = isNight ? 'text-[#EFE8D8]/60' : 'text-[#241E18]/56';
  const dividerBg = isNight ? 'bg-[#EFE8D8]/14' : 'bg-[#241E18]/12';
  const hoverBg = isNight ? 'hover:bg-[#EFE8D8]/10' : 'hover:bg-[#241E18]/6';
  const activeBg = isNight
    ? 'bg-[#C8533B]/25 text-[#F6C8B8]'
    : 'bg-[#B43C27]/10 text-[#A4321E]';
  const hairlineBorder = isNight ? 'border-[#EFE8D8]/12' : 'border-[#241E18]/10';
  const weatherLabel = describeWeather(environmentSettings);

  const elevationSpan = SUN_ELEVATION_MAX_DEG - SUN_ELEVATION_MIN_DEG;
  const setSunDirectionFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
    onEnvironmentSettingsChange({
      sunAzimuthDeg: x * 360 - 180,
      sunElevationDeg: SUN_ELEVATION_MAX_DEG - y * elevationSpan,
    });
  };
  const handleDirectionKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 5;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onEnvironmentSettingsChange({ sunAzimuthDeg: environmentSettings.sunAzimuthDeg - step });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onEnvironmentSettingsChange({ sunAzimuthDeg: environmentSettings.sunAzimuthDeg + step });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      onEnvironmentSettingsChange({ sunElevationDeg: environmentSettings.sunElevationDeg + step });
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      onEnvironmentSettingsChange({ sunElevationDeg: environmentSettings.sunElevationDeg - step });
    }
  };

  // 纯净留影模式：100% 留白画布，轻点退出
  if (photoMode) {
    return (
      <div
        className="fixed inset-0 z-20 cursor-pointer"
        onClick={onExitPhotoMode}
        role="button"
        tabIndex={0}
        aria-label="轻点屏幕退出拍照模式"
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            onExitPhotoMode();
          }
        }}
      >
        {showPhotoHint && (
          <div
            className={`font-editorial pointer-events-none fixed bottom-7 left-1/2 -translate-x-1/2 rounded-md px-4 py-1.5 text-xs tracking-[0.18em] transition-opacity duration-500 ${surface}`}
          >
            轻点画布恢复界面
          </div>
        )}
      </div>
    );
  }

  // 入画漫游模式：极简单行浮标，保留 97% 视野
  if (flyMode) {
    return (
      <div className="font-editorial pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-5 sm:p-6">
        <div className="flex items-start justify-between">
          <div className={`pointer-events-auto flex h-9 items-center gap-2 rounded-md px-3.5 text-xs tracking-[0.16em] ${surface}`}>
            <Compass className="h-3.5 w-3.5 text-[#B43C27]" />
            <span>入画漫游</span>
          </div>
          <button
            type="button"
            data-testid="btn-exit-fly"
            onClick={onExitFlyMode}
            className={`zen-icon-btn pointer-events-auto flex h-9 items-center gap-1.5 rounded-md px-3.5 text-xs tracking-[0.14em] ${surface} ${hoverBg}`}
          >
            <X className="h-3.5 w-3.5 text-[#B43C27]" />
            <span>退回俯瞰</span>
          </button>
        </div>

        <div className="flex justify-center">
          <p className={`rounded-md px-3.5 py-1 text-[11px] tracking-[0.1em] ${surface} opacity-85`}>
            WASD / 方向键漫步 · Q / E 升降 · 拖拽环顾 · Shift 加速 · Esc 退出
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="font-editorial pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-6">
      {/* 顶行：极简竖排题款 + 单条薄雾工具条 */}
      <div className="flex items-start justify-between gap-3 sm:gap-4">
        {/* 左上：无框竖排书画题款、朱文小印与静谧一行元信息 */}
        <div className="pointer-events-auto flex min-w-0 items-start gap-2.5 sm:gap-3">
          <div className="flex flex-col items-center gap-1.5 select-none">
            <h1
              style={{ writingMode: 'vertical-rl' }}
              className={`font-editorial text-lg font-semibold tracking-[0.3em] transition-colors duration-300 ${
                isNight
                  ? 'text-[#F3ECDC] drop-shadow-[0_1px_6px_rgba(8,14,24,0.8)]'
                  : 'text-[#1F1A14]'
              }`}
            >
              口袋江南
            </h1>
            <span aria-hidden="true" className="seal-stamp font-editorial">
              江南
            </span>
          </div>

          <div className="mt-1 flex min-w-0 flex-col items-start gap-1">
            <div
              className={`flex items-center gap-2 text-[11px] font-medium tracking-[0.08em] transition-colors duration-300 ${
                isNight
                  ? 'text-[#F4EEE0]/88 drop-shadow-[0_1px_4px_rgba(8,14,24,0.85)]'
                  : 'text-[#1C1712]/85 drop-shadow-[0_1px_1px_rgba(248,244,236,0.65)]'
              }`}
            >
              <span data-testid="voxel-count" className="tabular-nums">
                {blockCount} 块
              </span>
              <span aria-hidden="true" className="hidden opacity-40 sm:inline">·</span>
              <span
                data-testid="undo-status"
                className="hidden tabular-nums sm:inline"
                title={`可撤销 ${undoCount} 步，可重做 ${redoCount} 步`}
              >
                {canUndo ? `可撤 ${undoCount}` : '初稿'}
              </span>
            </div>

            <button
              type="button"
              data-testid="weather-chip"
              onClick={() => toggleDrawer('environment')}
              title="点击调节时辰与天气"
              className={`zen-icon-btn flex items-center gap-1.5 rounded px-1 py-0.5 -ml-1 text-[11px] font-medium tracking-[0.12em] transition-colors ${
                isNight
                  ? 'text-[#F4EEE0]/90 hover:text-white drop-shadow-[0_1px_4px_rgba(8,14,24,0.85)]'
                  : 'text-[#1C1712]/88 hover:text-[#B43C27] drop-shadow-[0_1px_1px_rgba(248,244,236,0.65)]'
              }`}
            >
              {environmentSettings.rainIntensity > 0.03 ? (
                <CloudRain className="h-3 w-3 shrink-0 opacity-80" />
              ) : environmentSettings.fogIntensity > 0.5 ? (
                <CloudFog className="h-3 w-3 shrink-0 opacity-80" />
              ) : (
                <Sun className="h-3 w-3 shrink-0 opacity-80" />
              )}
              <span className="text-left leading-snug sm:whitespace-nowrap">{timeOfDay.label} · {weatherLabel}</span>
            </button>
          </div>
        </div>

        {/* 右上：单一整合极简薄雾工具条（零多框堆砌） */}
        <nav
          aria-label="视图与画卷工具"
          className={`pointer-events-auto flex h-9 shrink-0 items-center rounded-md px-1 ${surface}`}
        >
          <button
            type="button"
            data-testid="btn-fly-mode"
            onClick={() => {
              setActiveDrawer('none');
              setMoreMenuOpen(false);
              onToggleFlyMode();
            }}
            aria-label="入画漫游"
            title="降至街巷水面近距离漫步"
            className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.12em] whitespace-nowrap shrink-0 ${hoverBg}`}
          >
            <Compass className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="hidden md:inline">入画</span>
          </button>

          <button
            type="button"
            data-testid="btn-almanac"
            onClick={() => toggleDrawer('almanac')}
            aria-label="营造图鉴"
            aria-expanded={almanacOpen}
            title={`江南营造图鉴（已收录 ${almanacUnlockedIds.length}/${ALMANAC_ENTRIES.length}）`}
            className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.1em] whitespace-nowrap shrink-0 ${
              almanacOpen ? activeBg : hoverBg
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="hidden lg:inline">图鉴</span>
            <span className={`hidden text-[10px] tabular-nums sm:inline ${almanacOpen ? '' : mutedText}`}>
              {almanacUnlockedIds.length}/{ALMANAC_ENTRIES.length}
            </span>
          </button>

          <button
            type="button"
            data-testid="btn-library"
            onClick={() => toggleDrawer('library')}
            aria-label="我的画卷与分享"
            aria-expanded={libraryOpen}
            title="我的江南画卷与短链分享"
            className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.12em] whitespace-nowrap shrink-0 ${
              libraryOpen ? activeBg : hoverBg
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="hidden lg:inline">画卷</span>
          </button>

          <span aria-hidden="true" className={`mx-1 h-4 w-px shrink-0 ${dividerBg}`} />

          <button
            type="button"
            onClick={() => toggleDrawer('environment')}
            aria-label="时辰与天气"
            aria-expanded={environmentPanelOpen}
            title="调节时辰、日光与风雨"
            className={`zen-icon-btn hidden h-7 w-8 items-center justify-center rounded shrink-0 sm:flex ${
              environmentPanelOpen ? activeBg : hoverBg
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? '开启音效' : '静音'}
            title={muted ? '开启环境声景' : '静音'}
            className={`zen-icon-btn flex h-7 w-8 items-center justify-center rounded shrink-0 ${hoverBg} ${
              muted ? 'opacity-45' : ''
            }`}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onToggleMusic}
            aria-label={musicEnabled ? '关闭古琴雅乐' : '开启古琴雅乐'}
            title={musicEnabled ? '古琴雅乐：开' : '古琴雅乐：关'}
            className={`zen-icon-btn hidden h-7 w-8 items-center justify-center rounded shrink-0 sm:flex ${
              musicEnabled ? activeBg : `${hoverBg} opacity-55`
            }`}
          >
            <Music2 className="h-3.5 w-3.5" />
          </button>

          <span aria-hidden="true" className={`mx-1 h-4 w-px shrink-0 ${dividerBg}`} />

          <button
            type="button"
            onClick={() => {
              setActiveDrawer('none');
              setMoreMenuOpen(false);
              onEnterPhotoMode();
            }}
            aria-label="纯粹留影"
            title="隐藏界面，纯粹留影"
            className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.12em] whitespace-nowrap shrink-0 ${hoverBg}`}
          >
            <Camera className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="hidden md:inline">留影</span>
          </button>
        </nav>
      </div>

      {/* 右侧抽屉 1：时辰与天气 */}
      {environmentPanelOpen && (
        <section
          aria-label="时辰与天气设置"
          className={`pointer-events-auto fixed top-[4.25rem] right-4 z-20 zen-scroll max-h-[calc(100vh-11.5rem)] sm:max-h-[calc(100vh-8rem)] w-[min(18.5rem,calc(100vw-2rem))] overflow-y-auto rounded-md p-4 sm:right-6 ${surface}`}
        >
          <div className="mb-3.5 flex items-baseline justify-between">
            <h2 className="text-xs font-semibold tracking-[0.18em]">天时声景</h2>
            <span className={`text-[10px] tracking-[0.08em] ${mutedText}`}>
              {timeOfDay.label} · {weatherLabel}
            </span>
          </div>

          <div className="mb-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span>时辰</span>
              <span data-testid="time-of-day-label" className={mutedText}>{timeOfDay.label}</span>
            </div>
            <input
              aria-label="时辰"
              data-testid="time-of-day"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={environmentSettings.timeOfDay}
              onChange={(event) => onEnvironmentSettingsChange({ timeOfDay: Number(event.currentTarget.value) })}
              className="zen-range w-full"
            />
            <div role="group" aria-label="快捷时辰" className="mt-2.5 grid grid-cols-4 gap-1">
              {TIME_OF_DAY_PRESETS.map((preset) => {
                const active = timeOfDay.key === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    data-testid={`tod-${preset.key}`}
                    aria-pressed={active}
                    title={`${preset.label} · ${preset.hint}`}
                    onClick={() => {
                      onUiTap?.('preset');
                      onEnvironmentSettingsChange({ timeOfDay: preset.at });
                    }}
                    className={`zen-icon-btn h-7 rounded text-[11px] tracking-[0.14em] ${
                      active ? activeBg : `${hoverBg} ${mutedText}`
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div role="group" aria-label="天气预设" className={`mb-4 grid grid-cols-4 gap-1 border-t pt-3 ${hairlineBorder}`}>
            {WEATHER_PRESETS.map((preset) => {
              const active = matchesPreset(environmentSettings, preset);
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`weather-${preset.id}`}
                  aria-pressed={active}
                  title={preset.hint}
                  onClick={() => {
                    onUiTap?.('preset');
                    onEnvironmentSettingsChange(preset.settings);
                  }}
                  className={`zen-icon-btn h-8 rounded text-[11px] tracking-[0.14em] ${
                    active ? `${activeBg} font-medium` : `${hoverBg} ${mutedText}`
                  }`}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>

          <div className={`mb-4 border-t pt-3 ${hairlineBorder}`}>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span>日光方位</span>
              <span className={`tabular-nums text-[10px] ${mutedText}`}>
                {Math.round(environmentSettings.sunAzimuthDeg)}° / {Math.round(environmentSettings.sunElevationDeg)}°
              </span>
            </div>
            <div
              role="group"
              data-testid="sun-direction-pad"
              aria-label="日光方向控制板，可用方向键调整"
              tabIndex={0}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setSunDirectionFromPointer(event);
              }}
              onPointerMove={(event) => {
                if (event.buttons !== 0) setSunDirectionFromPointer(event);
              }}
              onKeyDown={handleDirectionKeyDown}
              className="relative h-20 touch-none overflow-hidden rounded border border-current/15 bg-gradient-to-b from-[#BDD4D2]/70 via-[#B6B0A0]/45 to-[#1E3346]/85 focus-visible:outline-2 focus-visible:outline-[#B43C27]"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#FAF3E4]/65"
                style={{
                  top: `${8 + (SUN_ELEVATION_MAX_DEG / elevationSpan) * 84}%`,
                }}
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#FAF2DC] shadow ${
                  isNight ? 'bg-[#E6B756]' : 'bg-[#B43C27]'
                }`}
                style={{
                  left: `${8 + ((environmentSettings.sunAzimuthDeg + 180) / 360) * 84}%`,
                  top: `${8 + ((SUN_ELEVATION_MAX_DEG - environmentSettings.sunElevationDeg) / elevationSpan) * 84}%`,
                }}
              />
            </div>
            <p className={`mt-1 text-[10px] ${mutedText}`}>拖至虚线下方即入夜亮窗</p>
          </div>

          <div className={`space-y-3 border-t pt-3 ${hairlineBorder}`}>
            <div role="group" aria-label="声音开关" className="grid grid-cols-2 gap-1">
              <button
                type="button"
                data-testid="panel-toggle-mute"
                aria-pressed={!muted}
                onClick={onToggleMute}
                className={`zen-icon-btn flex h-8 items-center justify-center gap-1.5 rounded text-[11px] tracking-[0.12em] ${
                  muted ? `${hoverBg} ${mutedText}` : activeBg
                }`}
              >
                {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                <span>{muted ? '已静音' : '音效开'}</span>
              </button>
              <button
                type="button"
                data-testid="panel-toggle-music"
                aria-pressed={musicEnabled}
                onClick={onToggleMusic}
                className={`zen-icon-btn flex h-8 items-center justify-center gap-1.5 rounded text-[11px] tracking-[0.12em] ${
                  musicEnabled ? activeBg : `${hoverBg} ${mutedText}`
                }`}
              >
                <Music2 className="h-3.5 w-3.5" />
                <span>{musicEnabled ? '雅乐开' : '雅乐关'}</span>
              </button>
            </div>
            {[
              {
                label: '光照',
                valueText: `${environmentSettings.lightIntensity.toFixed(2)}×`,
                value: environmentSettings.lightIntensity,
                max: 1.5,
                onChange: (v: number) => onEnvironmentSettingsChange({ lightIntensity: v }),
              },
              {
                label: '雨量',
                valueText: `${Math.round(environmentSettings.rainIntensity * 100)}%`,
                value: environmentSettings.rainIntensity,
                max: 1,
                onChange: (v: number) => onEnvironmentSettingsChange({ rainIntensity: v }),
              },
              {
                label: '雾度',
                valueText: `${Math.round(environmentSettings.fogIntensity * 100)}%`,
                value: environmentSettings.fogIntensity,
                max: 1,
                onChange: (v: number) => onEnvironmentSettingsChange({ fogIntensity: v }),
              },
              {
                label: '风力',
                valueText: `${Math.round(environmentSettings.windStrength * 100)}%`,
                value: environmentSettings.windStrength,
                max: 1,
                onChange: (v: number) => onEnvironmentSettingsChange({ windStrength: v }),
              },
              {
                label: '声景',
                valueText: muted ? '静音' : `${Math.round(ambienceVolume * 100)}%`,
                value: ambienceVolume,
                max: 1,
                onChange: onAmbienceVolumeChange,
              },
            ].map((item) => (
              <label key={item.label} className="block">
                <span className="mb-1 flex items-center justify-between text-[11px]">
                  <span>{item.label}</span>
                  <span className={`tabular-nums text-[10px] ${mutedText}`}>{item.valueText}</span>
                </span>
                <input
                  aria-label={item.label}
                  type="range"
                  min="0"
                  max={item.max}
                  step="0.01"
                  value={item.value}
                  onChange={(e) => item.onChange(Number(e.currentTarget.value))}
                  className="zen-range w-full"
                />
              </label>
            ))}
          </div>
        </section>
      )}

      {/* 右侧抽屉 2：江南营造图鉴（极简册页排布，无嵌套卡片盒） */}
      {almanacOpen && (
        <section
          aria-label="江南营造图鉴"
          data-testid="almanac-drawer"
          className={`pointer-events-auto fixed top-[4.25rem] right-4 z-20 zen-scroll max-h-[calc(100vh-11.5rem)] sm:max-h-[calc(100vh-8rem)] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto rounded-md p-4 sm:right-6 ${surface}`}
        >
          <div className={`mb-3 flex items-baseline justify-between border-b pb-3 ${hairlineBorder}`}>
            <div>
              <h2 className="text-xs font-semibold tracking-[0.18em]">江南营造图鉴</h2>
              <p className={`mt-1 text-[10px] ${mutedText}`}>
                亲手落块即可收录，亦可试搭观摩法式
              </p>
            </div>
            <span className="tabular-nums text-xs font-medium text-[#B43C27]">
              {almanacUnlockedIds.length} / {ALMANAC_ENTRIES.length}
            </span>
          </div>

          <div className="divide-y divide-current/8">
            {ALMANAC_ENTRIES.map((entry) => {
              const unlocked = unlockedSet.has(entry.id);
              return (
                <div
                  key={entry.id}
                  data-testid={`almanac-item-${entry.id}`}
                  className="flex items-start justify-between gap-3 py-3 first:pt-1 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5 text-xs">
                      <span className="font-semibold tracking-[0.08em]">{entry.title}</span>
                      <span aria-hidden="true" className={`text-[10px] ${mutedText}`}>·</span>
                      <span className={`text-[10px] ${mutedText}`}>
                        {ALMANAC_CATEGORY_LABEL[entry.category]}
                      </span>
                      {unlocked && (
                        <>
                          <span aria-hidden="true" className={`text-[10px] ${mutedText}`}>·</span>
                          <span className="text-[10px] text-[#B43C27]">已收录</span>
                        </>
                      )}
                    </div>
                    <p className={`mt-1 text-[11px] leading-relaxed ${mutedText}`}>
                      {entry.lore}
                    </p>
                    <p className="mt-1 text-[10px] opacity-65">
                      {entry.recipeHint}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid={`almanac-try-${entry.id}`}
                    onClick={() => {
                      onTryAlmanacRecipe(entry.id, entry.title);
                      setActiveDrawer('none');
                    }}
                    className={`zen-icon-btn shrink-0 rounded border px-2.5 py-1 text-[11px] tracking-[0.1em] ${hairlineBorder} ${hoverBg}`}
                  >
                    试搭
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 右侧抽屉 3：我的江南画卷（多岛画廊 + 短链分享） */}
      {libraryOpen && (
        <section
          aria-label="我的江南画卷"
          data-testid="library-drawer"
          className={`pointer-events-auto fixed top-[4.25rem] right-4 z-20 zen-scroll max-h-[calc(100vh-11.5rem)] sm:max-h-[calc(100vh-8rem)] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto rounded-md p-4 sm:right-6 ${surface}`}
        >
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-xs font-semibold tracking-[0.18em]">我的江南画卷</h2>
            <span className={`tabular-nums text-[10px] ${mutedText}`}>
              共 {libraryEntries.length} 卷
            </span>
          </div>

          <div className={`mb-3 grid grid-cols-2 gap-2 border-b pb-3 ${hairlineBorder}`}>
            <button
              type="button"
              data-testid="btn-share-link"
              onClick={() => void onShareLink()}
              className={`zen-icon-btn flex h-8 items-center justify-center gap-1.5 rounded text-[11px] tracking-[0.12em] ${activeBg}`}
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>复制短链</span>
            </button>
            <button
              type="button"
              data-testid="btn-save-new-town"
              onClick={onSaveAsNewTown}
              className={`zen-icon-btn flex h-8 items-center justify-center gap-1.5 rounded border text-[11px] tracking-[0.12em] ${hairlineBorder} ${hoverBg}`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>另存新卷</span>
            </button>
          </div>

          {libraryEntries.length === 0 ? (
            <p className={`py-6 text-center text-[11px] ${mutedText}`}>
              在水面筑屋后，画卷会自动收录于此
            </p>
          ) : (
            <div className="divide-y divide-current/8">
              {libraryEntries.map((entry) => {
                const isCurrent = entry.id === currentLibraryId;
                const isEditing = editingTownId === entry.id;
                const todLabel = getTimeOfDayState(entry.timeOfDay).label;
                return (
                  <div
                    key={entry.id}
                    data-testid={`library-card-${entry.id}`}
                    className="flex items-center gap-3 py-2.5 first:pt-0.5 last:pb-0"
                  >
                    <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-current/6">
                      {entry.thumbnail ? (
                        <img
                          src={entry.thumbnail}
                          alt={entry.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className={`flex h-full w-full items-center justify-center text-[10px] ${mutedText}`}>
                          江南卷
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={editingTownName}
                            maxLength={16}
                            autoFocus
                            onChange={(e) => setEditingTownName(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (editingTownName.trim()) {
                                  onRenameLibraryTown(entry.id, editingTownName.trim());
                                }
                                setEditingTownId(null);
                              } else if (e.key === 'Escape') {
                                setEditingTownId(null);
                              }
                            }}
                            className={`w-full rounded border bg-transparent px-1.5 py-0.5 text-xs outline-none ${hairlineBorder}`}
                          />
                          <button
                            type="button"
                            aria-label="确认重命名"
                            onClick={() => {
                              if (editingTownName.trim()) {
                                onRenameLibraryTown(entry.id, editingTownName.trim());
                              }
                              setEditingTownId(null);
                            }}
                            className={`zen-icon-btn flex h-6 w-6 items-center justify-center rounded ${activeBg}`}
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-baseline gap-1.5">
                          <span className="truncate text-xs font-medium">{entry.name}</span>
                          {isCurrent && (
                            <span className="shrink-0 text-[10px] text-[#B43C27]">当前</span>
                          )}
                        </div>
                      )}

                      <div className={`mt-0.5 text-[10px] tabular-nums ${mutedText}`}>
                        {entry.blockCount} 块 · {todLabel}
                      </div>

                      <div className="mt-1.5 flex items-center gap-1">
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenLibraryTown(entry.id);
                              setActiveDrawer('none');
                            }}
                            className={`zen-icon-btn rounded border px-2 py-0.5 text-[10px] ${hairlineBorder} ${hoverBg}`}
                          >
                            展开
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`重命名 ${entry.name}`}
                          onClick={() => {
                            setEditingTownId(entry.id);
                            setEditingTownName(entry.name);
                          }}
                          className={`zen-icon-btn flex h-5 w-5 items-center justify-center rounded ${mutedText} ${hoverBg}`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {!isCurrent &&
                          (confirmDeleteId === entry.id ? (
                            <>
                              <button
                                type="button"
                                data-testid={`library-confirm-delete-${entry.id}`}
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  onDeleteLibraryTown(entry.id);
                                }}
                                className="zen-icon-btn rounded bg-[#B43C27] px-2 py-0.5 text-[10px] text-[#FAF0DE]"
                              >
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className={`zen-icon-btn rounded px-1.5 py-0.5 text-[10px] ${mutedText} ${hoverBg}`}
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-label={`删除 ${entry.name}`}
                              title="删除此卷（不可恢复）"
                              onClick={() => setConfirmDeleteId(entry.id)}
                              className={`zen-icon-btn flex h-5 w-5 items-center justify-center rounded ${mutedText} hover:text-[#B43C27]`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 图鉴新发现轻提示 */}
      {almanacToast && (
        <div
          role="status"
          data-testid="almanac-toast"
          className={`animate-seal-pop pointer-events-auto fixed top-16 left-1/2 z-30 flex items-center gap-3 rounded-md px-4 py-2 ${surface}`}
        >
          <span className="text-[11px] font-medium text-[#B43C27]">收录图鉴</span>
          <span className="text-xs font-semibold tracking-[0.1em]">{almanacToast.title}</span>
          <span className={`hidden text-[11px] sm:inline ${mutedText}`}>{almanacToast.lore}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={onDismissAlmanacToast}
            className={`zen-icon-btn ml-1 rounded p-0.5 ${mutedText}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 文件/分享静谧提示 */}
      {fileNotice && (
        <div
          role="status"
          data-testid="file-notice"
          className={`pointer-events-none fixed left-1/2 z-30 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md px-4 py-1.5 text-center text-xs leading-relaxed tracking-[0.1em] ${
            almanacToast ? 'top-[6.75rem]' : 'top-16'
          } ${surface} ${
            fileNotice.isError ? 'text-[#B43C27]' : ''
          }`}
        >
          {fileNotice.message}
        </div>
      )}

      {/* 底部：极简浮台（生长进度 + 矿物色点 + 精炼操作条） */}
      <div className="flex flex-col items-center gap-2">
        {blockCount === 0 && !growthState.active && (
          <div
            data-testid="empty-island-hint"
            className={`animate-float-in pointer-events-auto flex items-center gap-3 rounded-md px-4 py-2 text-xs tracking-[0.12em] ${surface}`}
          >
            <span>轻点水面，落下第一块青石</span>
            <span aria-hidden="true" className={`h-3.5 w-px ${dividerBg}`} />
            <button
              type="button"
              onClick={onRandomIsland}
              className={`zen-icon-btn flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${activeBg}`}
            >
              <Shuffle className="h-3 w-3" />
              <span>随机成镇</span>
            </button>
          </div>
        )}

        {showTips && blockCount > 0 && !growthState.active && (
          <div
            role="note"
            data-testid="first-run-tips"
            className={`animate-float-in pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-md py-1.5 pr-1.5 pl-3.5 text-[11px] tracking-[0.08em] ${surface}`}
          >
            <span className="leading-relaxed">
              <span className="sm:hidden">轻点落块 · 长按拆除 · 单指旋转 · 双指缩放</span>
              <span className="hidden sm:inline">左键落块 · 右键拆除 · 拖拽旋转 · 滚轮缩放 · Shift+拖拽连铺</span>
            </span>
            <button
              type="button"
              aria-label="知道了"
              onClick={dismissTips}
              className={`zen-icon-btn shrink-0 rounded px-2 py-0.5 ${activeBg}`}
            >
              知道了
            </button>
          </div>
        )}

        {growthState.active && (
          <div
            data-testid="growth-banner"
            className={`pointer-events-auto flex items-center gap-3 rounded-md px-3.5 py-1.5 text-xs ${surface}`}
          >
            <span className="tracking-[0.12em]">
              营造中 · <span className="tabular-nums">{Math.round(growthState.progress * 100)}%</span>
            </span>
            <div className={`h-1 w-20 overflow-hidden rounded-full ${dividerBg}`}>
              <div
                className="h-full bg-[#B43C27] transition-all duration-150"
                style={{ width: `${Math.round(growthState.progress * 100)}%` }}
              />
            </div>
            <button
              type="button"
              data-testid="btn-skip-growth"
              onClick={onSkipGrowth}
              className={`zen-icon-btn flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${activeBg}`}
            >
              <FastForward className="h-3 w-3" />
              <span>立即落成</span>
            </button>
          </div>
        )}

        {/* 12 种江南设色：无框静谧色点行 */}
        <div
          role="radiogroup"
          aria-label="江南设色"
          className={`pointer-events-auto flex items-center gap-2 rounded-full px-3.5 py-1.5 ${surface}`}
        >
          <div className="flex items-center gap-1.5">
            {CANONICAL_PALETTE_IDS.map((pid) => {
              const spec = PALETTE_CATALOG[pid];
              const active = activePaletteId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`palette-${pid}`}
                  onClick={() => onSelectPalette(pid)}
                  title={spec.archetype ? `${spec.name} · ${spec.archetype}` : spec.name}
                  className={`zen-icon-btn relative flex h-5 w-5 items-center justify-center rounded-full ${
                    active ? 'scale-115 ring-[1.5px] ring-[#B43C27] ring-offset-2 ring-offset-transparent' : 'opacity-85 hover:opacity-100 hover:scale-110'
                  }`}
                >
                  <span
                    className="block h-full w-full overflow-hidden rounded-full border border-black/20"
                    style={{
                      background: `linear-gradient(180deg, ${spec.roofPrimary} 0%, ${spec.roofPrimary} 45%, ${spec.wall} 45%, ${spec.wall} 100%)`,
                    }}
                  />
                </button>
              );
            })}
          </div>
          <span aria-hidden="true" className={`hidden h-3.5 w-px sm:inline-block ${dividerBg}`} />
          <span className="hidden whitespace-nowrap text-[11px] tracking-[0.12em] sm:inline">
            {activePaletteSpec.name}
          </span>
        </div>

        {/* 主操作浮条：筑屋 / 拆除 · 笔刷 · 撤销/重做 · 随机 · 更多(保存/加载/清空) */}
        <div ref={moreMenuRef} className="pointer-events-auto relative max-w-full">
        <div className={`zen-scroll-x flex h-10 items-center gap-1 overflow-x-auto rounded-md px-1.5 *:shrink-0 ${surface}`}>
          <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="建造模式">
            <button
              type="button"
              data-testid="btn-tool-build"
              onClick={() => onSelectToolMode('build')}
              aria-pressed={toolMode === 'build'}
              aria-label="筑屋"
              title="筑屋 (B)"
              className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.12em] whitespace-nowrap ${
                toolMode === 'build' ? activeBg : `${hoverBg} ${mutedText}`
              }`}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">筑屋</span>
            </button>
            <button
              type="button"
              data-testid="btn-tool-demolish"
              onClick={() => onSelectToolMode('demolish')}
              aria-pressed={toolMode === 'demolish'}
              aria-label="拆除"
              title="拆除 (X)，亦可右键 / 长按拆除"
              className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2 text-xs tracking-[0.12em] whitespace-nowrap ${
                toolMode === 'demolish' ? activeBg : `${hoverBg} ${mutedText}`
              }`}
            >
              <Eraser className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">拆除</span>
            </button>
            <button
              type="button"
              data-testid="btn-tool-garden"
              onClick={() => onSelectToolMode('garden')}
              aria-pressed={toolMode === 'garden'}
              aria-label="造园"
              title="造园笔刷「植」(G)：点空台基种竹林 / 花圃 / 荷塘，点水面建方塘荷池"
              className={`zen-icon-btn flex h-7 items-center gap-1 rounded px-2 text-xs tracking-[0.12em] whitespace-nowrap ${
                toolMode === 'garden' ? activeBg : `${hoverBg} ${mutedText}`
              }`}
            >
              <Sprout className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">植</span>
            </button>
            <button
              type="button"
              data-testid="btn-tool-path"
              onClick={() => onSelectToolMode('path')}
              aria-pressed={toolMode === 'path'}
              aria-label="小径"
              title="青石小径「径」(P)：点按或 Shift+拖拽铺设青石板路与临水石阶"
              className={`zen-icon-btn flex h-7 items-center gap-1 rounded px-2 text-xs tracking-[0.12em] whitespace-nowrap ${
                toolMode === 'path' ? activeBg : `${hoverBg} ${mutedText}`
              }`}
            >
              <Footprints className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">径</span>
            </button>
            <button
              type="button"
              data-testid="btn-tool-decorate"
              onClick={() => onSelectToolMode('decorate')}
              aria-pressed={toolMode === 'decorate'}
              aria-label="换饰"
              title="点击换装饰「饰」(D)：点屋墙切换花箱 / 竹帘 / 挂灯，点空台基切换石桌 / 盆景 / 石灯"
              className={`zen-icon-btn flex h-7 items-center gap-1 rounded px-2 text-xs tracking-[0.12em] whitespace-nowrap ${
                toolMode === 'decorate' ? activeBg : `${hoverBg} ${mutedText}`
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">饰</span>
            </button>
          </div>

          <span aria-hidden="true" className={`mx-0.5 h-4 w-px ${dividerBg}`} />

          {/* 连续铺设笔刷长度 (1..6) */}
          <div
            data-testid="brush-length-selector"
            className="flex items-center gap-0.5"
            title="连续铺设格数（亦可 Shift+滚轮调节，Shift+拖拽连续铺设）"
          >
            <button
              type="button"
              aria-label="减少铺设格数"
              disabled={brushLength <= 1}
              onClick={() => onBrushLengthChange(Math.max(1, brushLength - 1))}
              className={`zen-icon-btn flex h-7 w-6 items-center justify-center rounded text-xs disabled:opacity-30 ${hoverBg}`}
            >
              −
            </button>
            <span
              data-testid="brush-length-value"
              className="min-w-[1.5rem] text-center text-[11px] tabular-nums"
            >
              {brushLength}×
            </span>
            <button
              type="button"
              aria-label="增加铺设格数"
              disabled={brushLength >= MAX_BRUSH_LENGTH}
              onClick={() => onBrushLengthChange(Math.min(MAX_BRUSH_LENGTH, brushLength + 1))}
              className={`zen-icon-btn flex h-7 w-6 items-center justify-center rounded text-xs disabled:opacity-30 ${hoverBg}`}
            >
              +
            </button>
            {brushLength > 1 && (
              <button
                type="button"
                data-testid="btn-brush-mode"
                onClick={() => onBrushModeChange(BRUSH_MODE_LABELS[brushMode].next)}
                title="切换铺设方向：连排 / 叠层 / 片区"
                className={`zen-icon-btn ml-0.5 h-7 rounded px-2 text-[11px] whitespace-nowrap ${activeBg}`}
              >
                {BRUSH_MODE_LABELS[brushMode].label}
              </button>
            )}
          </div>

          <span aria-hidden="true" className={`mx-0.5 h-4 w-px ${dividerBg}`} />

          <button
            type="button"
            data-testid="btn-undo"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="撤销"
            title="撤销 (Ctrl+Z)"
            className={`zen-icon-btn flex h-7 w-8 items-center justify-center rounded disabled:opacity-30 ${hoverBg}`}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="btn-redo"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="重做"
            title="重做 (Ctrl+Y)"
            className={`zen-icon-btn flex h-7 w-8 items-center justify-center rounded disabled:opacity-30 ${hoverBg}`}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <span aria-hidden="true" className={`mx-0.5 h-4 w-px ${dividerBg}`} />

          <button
            type="button"
            onClick={onRandomIsland}
            aria-label="随机生成新岛屿"
            title="随机生长一座新江南水乡"
            className={`zen-icon-btn flex h-7 items-center gap-1.5 rounded px-2.5 text-xs tracking-[0.12em] whitespace-nowrap ${hoverBg}`}
          >
            <Shuffle className="h-3.5 w-3.5 opacity-80" />
            <span className="hidden sm:inline">随机</span>
          </button>

          {/* 更多操作弹出菜单（保存 / 加载 / 清空），保持主栏极简 */}
          <button
            type="button"
            data-testid="btn-more-menu"
            aria-label="更多画卷操作"
            aria-expanded={moreMenuOpen}
            title="保存、加载或清空"
            onClick={() => {
              onUiTap?.('default');
              setMoreMenuOpen((v) => !v);
            }}
            className={`zen-icon-btn flex h-7 w-8 items-center justify-center rounded ${
              moreMenuOpen ? activeBg : hoverBg
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>

          {moreMenuOpen && (
            <div
              role="menu"
              className={`absolute right-0 bottom-[calc(100%+3.35rem)] z-40 flex flex-col gap-0.5 rounded-md p-1.5 min-w-[7.5rem] ${surface}`}
            >
              <button
                type="button"
                role="menuitem"
                data-testid="btn-save"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onSaveIsland();
                }}
                className={`zen-icon-btn flex h-8 items-center gap-2 rounded px-2.5 text-xs tracking-[0.1em] ${hoverBg}`}
              >
                <Download className="h-3.5 w-3.5 opacity-75" />
                <span>导出画卷</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="btn-load"
                onClick={() => {
                  setMoreMenuOpen(false);
                  fileInputRef.current?.click();
                }}
                className={`zen-icon-btn flex h-8 items-center gap-2 rounded px-2.5 text-xs tracking-[0.1em] ${hoverBg}`}
              >
                <Upload className="h-3.5 w-3.5 opacity-75" />
                <span>导入画卷</span>
              </button>
              <div aria-hidden="true" className={`my-0.5 h-px w-full ${dividerBg}`} />
              <button
                type="button"
                role="menuitem"
                data-testid="btn-clear"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onClearIsland();
                }}
                className="zen-icon-btn flex h-8 items-center gap-2 rounded px-2.5 text-xs tracking-[0.1em] text-[#B43C27] hover:bg-[#B43C27]/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>清空岛屿</span>
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.json,text/plain,application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void onLoadIslandFile(file);
              event.currentTarget.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
};
