import React from 'react';
import {
  Camera,
  CloudFog,
  CloudRain,
  Download,
  Eraser,
  Hammer,
  Redo2,
  Shuffle,
  Sun,
  Trash2,
  Undo2,
  Music2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
  Wind,
} from 'lucide-react';
import {
  CANONICAL_PALETTE_IDS,
  PALETTE_CATALOG,
  normalizePaletteId,
  type PaletteId,
  type ToolMode,
} from '../game/types';
import type { BuildEnvironmentSettings } from '../render/environmentSettings';
import {
  SUN_ELEVATION_MAX_DEG,
  SUN_ELEVATION_MIN_DEG,
  TIME_OF_DAY_PRESETS,
  getTimeOfDayState,
} from '../render/environmentSettings';

interface WeatherPreset {
  id: string;
  name: string;
  hint: string;
  settings: Partial<BuildEnvironmentSettings>;
}

/** 四种江南天气册页：仅调节雨、雾、风，不与时辰主光方向/强度冲突 */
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

/** 依当前天气给出题签，如「烟雨 · 薄雾 · 和风」 */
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
  muted: boolean;
  musicEnabled: boolean;
  photoMode: boolean;
  showPhotoHint: boolean;
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  fileNotice: { message: string; isError: boolean } | null;
  environmentSettings: BuildEnvironmentSettings;
  ambienceVolume: number;
  onAmbienceVolumeChange: (volume: number) => void;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onEnvironmentSettingsChange: (update: Partial<BuildEnvironmentSettings>) => void;
  onToggleMute: () => void;
  onToggleMusic: () => void;
  onEnterPhotoMode: () => void;
  onExitPhotoMode: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRandomIsland: () => void;
  onClearIsland: () => void;
  onSaveIsland: () => void;
  onLoadIslandFile: (file: File) => void | Promise<void>;
  onUiTap?: (variant?: 'default' | 'preset') => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  palette,
  toolMode,
  muted,
  musicEnabled,
  photoMode,
  showPhotoHint,
  blockCount,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  fileNotice,
  environmentSettings,
  ambienceVolume,
  onAmbienceVolumeChange,
  onSelectPalette,
  onSelectToolMode,
  onEnvironmentSettingsChange,
  onToggleMute,
  onToggleMusic,
  onEnterPhotoMode,
  onExitPhotoMode,
  onUndo,
  onRedo,
  onRandomIsland,
  onClearIsland,
  onSaveIsland,
  onLoadIslandFile,
  onUiTap,
}) => {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [environmentPanelOpen, setEnvironmentPanelOpen] = React.useState(false);
  const activePaletteId = normalizePaletteId(palette);
  const activePaletteSpec = PALETTE_CATALOG[activePaletteId];
  const timeOfDay = getTimeOfDayState(environmentSettings.timeOfDay);

  const inkLineBtn = 'silk-btn text-[#241C14]';
  const popoverSurface = 'silk-panel text-[#2A2218]';
  const activeSealBtn = 'silk-btn silk-btn-active text-[#9E311E]';
  const weatherLabel = describeWeather(environmentSettings);
  const mutedText = 'text-[#5D5140]';
  const subtleDivider = 'bg-[#2A2218]/18';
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

  // Pure Photo Mode: 100% unobstructed canvas, tap anywhere to restore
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
            className={`font-editorial pointer-events-none fixed bottom-8 left-1/2 -translate-x-1/2 rounded-[3px] px-4 py-1.5 text-xs tracking-[0.16em] transition-opacity duration-500 ${popoverSurface}`}
          >
            轻点屏幕恢复界面
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="font-editorial pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-6">
      {/* 顶行：题款、建造状态与音频控制 */}
      <div className="flex items-start justify-between gap-3">
        {/* 左上角：宋画册页竖排题款与朱文印 */}
        <div className="pointer-events-auto relative flex items-start gap-3">
          {/* 竖排题款与下方朱文印（落于左上绢本留白区；夜间自适应月白墨色保可读性） */}
          <div className="flex flex-col items-center gap-1.5 select-none">
            <h1
              style={{ writingMode: 'vertical-rl' }}
              className={`font-editorial text-base font-semibold tracking-[0.28em] transition-colors duration-300 sm:text-xl ${
                timeOfDay.nightFactor > 0.65
                  ? 'text-[#EFE6D2] drop-shadow-[0_1px_4px_rgba(10,18,28,0.75)]'
                  : 'text-[#241C14]'
              }`}
            >
              口袋江南
            </h1>
            {/* 下钤朱文小印 */}
            <span aria-hidden="true" className="seal-stamp font-editorial">
              江南
            </span>
          </div>

          <div className="mt-0.5 flex flex-col items-start gap-1.5">
            {/* 实时建造状态 */}
            <div
              className={`hidden items-center gap-1.5 text-[11px] tracking-[0.08em] transition-colors duration-300 sm:flex ${
                timeOfDay.nightFactor > 0.65
                  ? 'text-[#D6CFC0] drop-shadow-[0_1px_3px_rgba(10,18,28,0.75)]'
                  : 'text-[#5D5140]'
              }`}
            >
              <span data-testid="voxel-count" className="tabular-nums">
                {blockCount} 块
              </span>
              <span aria-hidden="true" className="opacity-40">·</span>
              <span
                data-testid="undo-status"
                className="tabular-nums"
                title={`可撤销 ${undoCount} 步，可重做 ${redoCount} 步`}
              >
                {canUndo ? `可撤 ${undoCount} 步` : '未改动'}
              </span>
            </div>
            {/* 天气题签：点击展开天气册页 */}
            <button
              type="button"
              data-testid="weather-chip"
              onClick={() => setEnvironmentPanelOpen((open) => !open)}
              title="当前天气，点击调节"
              className="weather-chip flex items-center gap-1.5 rounded-[3px] px-2 py-1 text-[11px] tracking-[0.14em] text-[#3A3024]"
            >
              {environmentSettings.rainIntensity > 0.03 ? (
                <CloudRain className="h-3.5 w-3.5 shrink-0 text-[#4F6F6C]" />
              ) : environmentSettings.fogIntensity > 0.5 ? (
                <CloudFog className="h-3.5 w-3.5 shrink-0 text-[#4F6F6C]" />
              ) : (
                <Sun className="h-3.5 w-3.5 shrink-0 text-[#B5813A]" />
              )}
              <span>{timeOfDay.label} · {weatherLabel}</span>
            </button>
          </div>
        </div>

        {/* 右上角：音效、背景音乐与留影工具 */}
        <div className="pointer-events-auto flex items-start gap-2">
          {/* 静音开关（淡墨线框） */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? '取消静音' : '静音'}
            aria-pressed={muted}
            title={muted ? '开启五声音效' : '静音'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] ${inkLineBtn}`}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onToggleMusic}
            aria-label={musicEnabled ? '关闭背景音乐' : '开启背景音乐'}
            aria-pressed={musicEnabled}
            title={musicEnabled ? '关闭民乐背景音乐' : '开启民乐背景音乐'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] ${
              musicEnabled ? activeSealBtn : inkLineBtn
            }`}
          >
            <Music2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              onUiTap?.('default');
              setEnvironmentPanelOpen((open) => !open);
            }}
            aria-label={environmentPanelOpen ? '关闭光照与天气设置' : '光照与天气设置'}
            aria-expanded={environmentPanelOpen}
            title="调节天气、日光、风雨雾与环境声"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] ${
              environmentPanelOpen ? activeSealBtn : inkLineBtn
            }`}
          >
            <Sun className="h-4 w-4" />
          </button>

          {/* 拍照留影（淡墨线框） */}
          <button
            type="button"
            onClick={onEnterPhotoMode}
            aria-label="拍照模式"
            title="隐藏界面，纯净留影"
            className={`flex h-10 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.12em] sm:px-3 ${inkLineBtn}`}
          >
            <Camera className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">留影</span>
          </button>

        </div>
      </div>

      {environmentPanelOpen && (
        <section
          aria-label="时辰与天气设置"
          className={`pointer-events-auto fixed top-[4.75rem] right-4 z-20 max-h-[calc(100vh-6rem)] w-[min(19.5rem,calc(100vw-2rem))] overflow-y-auto rounded-[4px] p-3 sm:right-6 ${popoverSurface}`}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-[0.16em]">时辰与天气册页</h2>
            <span className={`text-[10px] tracking-[0.08em] ${mutedText}`}>{timeOfDay.label} · {weatherLabel}</span>
          </div>

          <div className="mb-3">
            <label className="block">
              <span className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5"><Sun className="h-3.5 w-3.5" />时辰</span>
                <span data-testid="time-of-day-label" className={mutedText}>{timeOfDay.label}</span>
              </span>
              <input
                aria-label="时辰"
                data-testid="time-of-day"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={environmentSettings.timeOfDay}
                onChange={(event) => onEnvironmentSettingsChange({ timeOfDay: Number(event.currentTarget.value) })}
                className="h-4 w-full cursor-pointer accent-[#C2452F]"
              />
            </label>
            <div role="group" aria-label="快捷时辰" className="mt-1.5 grid grid-cols-4 gap-1.5">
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
                    className={`flex h-7 items-center justify-center rounded-[3px] text-[11px] tracking-[0.14em] ${
                      active ? activeSealBtn : inkLineBtn
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 四时天气预设 */}
          <div role="group" aria-label="天气预设" className="mb-3 grid grid-cols-4 gap-1.5">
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
                  className={`flex h-11 flex-col items-center justify-center rounded-[3px] text-[12px] leading-tight tracking-[0.12em] ${
                    active ? activeSealBtn : inkLineBtn
                  }`}
                >
                  <span className="font-semibold">{preset.name}</span>
                </button>
              );
            })}
          </div>
          <div aria-hidden="true" className={`mb-3 h-px w-full ${subtleDivider}`} />

          <div className="mb-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><Sun className="h-3.5 w-3.5" />日光方向</span>
              <span className={mutedText}>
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
              className="relative h-24 touch-none overflow-hidden rounded-[3px] border border-[#2A2218]/28 bg-gradient-to-b from-[#C7DDDA]/75 via-[#B9B2A2]/50 to-[#2B465A]/85 focus-visible:outline-2 focus-visible:outline-[#C2452F]"
            >
              <div aria-hidden="true" className="absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, index) => (
                  <span key={index} className="border border-[#2A2218]/10" />
                ))}
              </div>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#F4EBDA]/65"
                style={{
                  top: `${8 + (SUN_ELEVATION_MAX_DEG / elevationSpan) * 84}%`,
                }}
              />
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#F8E8B4] shadow-[0_1px_5px_rgba(42,34,24,0.42)] ${
                  timeOfDay.nightFactor > 0.65 ? 'bg-[#E8B856]' : 'bg-[#C2452F]'
                }`}
                style={{
                  left: `${8 + ((environmentSettings.sunAzimuthDeg + 180) / 360) * 84}%`,
                  top: `${8 + ((SUN_ELEVATION_MAX_DEG - environmentSettings.sunElevationDeg) / elevationSpan) * 84}%`,
                }}
              />
            </div>
            <p className={`mt-1 text-[10px] tracking-[0.04em] ${mutedText}`}>拖动光点（下移入夜亮窗）；方向键微调，Shift 加速</p>
          </div>

          <label className="mb-3 block">
            <span className="mb-1 flex items-center justify-between text-[11px]">
              <span>光照强度</span>
              <span className={mutedText}>{environmentSettings.lightIntensity.toFixed(2)}×</span>
            </span>
            <input
              aria-label="光照强度"
              type="range"
              min="0"
              max="1.5"
              step="0.01"
              value={environmentSettings.lightIntensity}
              onChange={(event) => onEnvironmentSettingsChange({ lightIntensity: Number(event.currentTarget.value) })}
              className="h-4 w-full cursor-pointer accent-[#C2452F]"
            />
          </label>

          <label className="mb-3 block">
            <span className="mb-1 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><CloudRain className="h-3.5 w-3.5" />雨量</span>
              <span className={mutedText}>{Math.round(environmentSettings.rainIntensity * 100)}%</span>
            </span>
            <input
              aria-label="雨量"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={environmentSettings.rainIntensity}
              onChange={(event) => onEnvironmentSettingsChange({ rainIntensity: Number(event.currentTarget.value) })}
              className="h-4 w-full cursor-pointer accent-[#C2452F]"
            />
          </label>

          <label className="mb-3 block">
            <span className="mb-1 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><CloudFog className="h-3.5 w-3.5" />雾度</span>
              <span className={mutedText}>{Math.round(environmentSettings.fogIntensity * 100)}%</span>
            </span>
            <input
              aria-label="雾度"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={environmentSettings.fogIntensity}
              onChange={(event) => onEnvironmentSettingsChange({ fogIntensity: Number(event.currentTarget.value) })}
              className="h-4 w-full cursor-pointer accent-[#C2452F]"
            />
          </label>

          <label className="mb-3 block">
            <span className="mb-1 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><Wind className="h-3.5 w-3.5" />风力</span>
              <span className={mutedText}>{Math.round(environmentSettings.windStrength * 100)}%</span>
            </span>
            <input
              aria-label="风力"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={environmentSettings.windStrength}
              onChange={(event) => onEnvironmentSettingsChange({ windStrength: Number(event.currentTarget.value) })}
              className="h-4 w-full cursor-pointer accent-[#C2452F]"
            />
          </label>

          <label className="block">
            <span className="mb-1 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><Waves className="h-3.5 w-3.5" />环境声景</span>
              <span className={mutedText}>{muted ? '已静音' : `${Math.round(ambienceVolume * 100)}%`}</span>
            </span>
            <input
              aria-label="环境声音量"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={ambienceVolume}
              onChange={(event) => onAmbienceVolumeChange(Number(event.currentTarget.value))}
              className="h-4 w-full cursor-pointer accent-[#C2452F]"
            />
          </label>
          <p className={`mt-2 text-[10px] leading-relaxed tracking-[0.04em] ${mutedText}`}>
            轻点画面即随晨午暮夜流转水声、风声、舟橹与江南市井天籁，远近随镜而动。
          </p>
        </section>
      )}

      {fileNotice && (
        <div
          role={fileNotice.isError ? 'alert' : 'status'}
          aria-live={fileNotice.isError ? 'assertive' : 'polite'}
          className={`pointer-events-none fixed top-20 left-1/2 z-30 -translate-x-1/2 rounded-[4px] px-4 py-2.5 text-sm ${popoverSurface} ${
            fileNotice.isError ? 'border-[#C2452F] text-[#9E311E]' : ''
          }`}
        >
          {fileNotice.message}
        </div>
      )}

      {/* 底部：宋画册页颜料碟色板（12 枚三色颜料碟）与淡墨线框操作条 */}
      <div className="flex flex-col items-center gap-2">
          {/* 第一排：12 枚三色颜料碟（墙 / 瓦 / 木三色一眼可读） */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 sm:gap-2.5">
            <div
              role="group"
              aria-label="十二套建筑设色"
              className="silk-panel flex flex-wrap items-center justify-center gap-1.5 rounded-[4px] px-2.5 py-1.5 sm:gap-2 sm:px-3"
            >
              {CANONICAL_PALETTE_IDS.map((pid) => {
                const spec = PALETTE_CATALOG[pid];
                const active = activePaletteId === pid;
                const [wallColor, roofColor, woodColor] = spec.swatchColors;
                return (
                  <button
                    key={pid}
                    type="button"
                    data-testid={`palette-${pid}`}
                    onClick={() => onSelectPalette(pid)}
                    aria-pressed={active}
                    aria-label={`${spec.name}（${spec.archetype}）`}
                    title={`${spec.name} · ${spec.archetype}`}
                    className={`group relative flex h-7 w-7 items-center justify-center rounded-full transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-[#C2452F] sm:h-8 sm:w-8 ${
                      active ? '-translate-y-0.5 scale-110' : 'hover:-translate-y-0.5 hover:scale-105'
                    }`}
                  >
                    {/* 颜料碟外圈：选中时朱砂+泥金细环 */}
                    <span
                      aria-hidden="true"
                      className={`relative flex h-6 w-6 flex-col overflow-hidden rounded-full border sm:h-7 sm:w-7 ${
                        active
                          ? 'border-[#C2452F] ring-2 ring-[#C79E4C]/85 ring-offset-1 ring-offset-[#DFD1B3]'
                          : 'border-[#2A2218]/38 group-hover:border-[#2A2218]/70'
                      }`}
                    >
                      {/* 上：瓦色 */}
                      <span
                        className="h-[42%] w-full"
                        style={{ backgroundColor: roofColor }}
                      />
                      {/* 中：墙色 */}
                      <span
                        className="h-[34%] w-full border-y border-[#2A2218]/18"
                        style={{ backgroundColor: wallColor }}
                      />
                      {/* 下：木色 */}
                      <span
                        className="h-[24%] w-full"
                        style={{ backgroundColor: woodColor }}
                      />
                    </span>
                  </button>
                );
              })}

              {/* 当前选中套色名与原型题注 */}
              <span
                aria-hidden="true"
                className={`hidden h-5 w-px shrink-0 md:block ${subtleDivider}`}
              />
              <div className="hidden min-w-[92px] flex-col leading-tight md:flex">
                <span className="text-xs font-semibold tracking-[0.14em] text-[#241C14]">
                  {activePaletteSpec.name}
                </span>
                <span className="text-[10px] tracking-[0.06em] text-[#5D5140]">
                  {activePaletteSpec.archetype}
                </span>
              </div>
            </div>
          </div>

          {/* 第二排：淡墨线框操作条（无重填充） */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            {/* 建造 / 拆除 */}
            <div
              role="group"
              aria-label="建造与拆除模式"
              className="silk-btn flex items-center overflow-hidden rounded-[3px]"
            >
              <button
                type="button"
                onClick={() => onSelectToolMode('build')}
                aria-pressed={toolMode === 'build'}
                className={`flex h-9 items-center gap-1.5 whitespace-nowrap px-3 text-xs tracking-[0.14em] transition-colors duration-150 ${
                  toolMode === 'build'
                    ? 'bg-[#2A2218] text-[#F4EBDA]'
                    : 'bg-transparent text-[#3A3024] hover:bg-[#2A2218]/6'
                }`}
              >
                <Hammer className="h-3.5 w-3.5 shrink-0" />
                <span>筑屋</span>
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-[#2A2218]/22" />
              <button
                type="button"
                onClick={() => onSelectToolMode('demolish')}
                aria-pressed={toolMode === 'demolish'}
                className={`flex h-9 items-center gap-1.5 whitespace-nowrap px-3 text-xs tracking-[0.14em] transition-colors duration-150 ${
                  toolMode === 'demolish'
                    ? 'bg-[#C2452F] text-[#F8F1E1]'
                    : 'bg-transparent text-[#3A3024] hover:bg-[#C2452F]/8'
                }`}
              >
                <Eraser className="h-3.5 w-3.5 shrink-0" />
                <span>拆除</span>
              </button>
            </div>

            {/* 撤销 / 重做 */}
            <div role="group" aria-label="撤销与重做" className="flex items-center gap-1">
              <button
                type="button"
                data-testid="btn-undo"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="撤销"
                title="撤销 (Ctrl+Z)"
                className={`flex h-9 items-center gap-1 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] ${
                  canUndo
                    ? inkLineBtn
                    : 'silk-btn cursor-not-allowed opacity-50 text-[#5D5140]'
                }`}
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden lg:inline">撤销</span>
              </button>
              <button
                type="button"
                data-testid="btn-redo"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="重做"
                title="重做 (Ctrl+Y / Ctrl+Shift+Z)"
                className={`flex h-9 items-center gap-1 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] ${
                  canRedo
                    ? inkLineBtn
                    : 'silk-btn cursor-not-allowed opacity-50 text-[#5D5140]'
                }`}
              >
                <Redo2 className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden lg:inline">重做</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              aria-label="选择 TXT 存档"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) onLoadIslandFile(file);
              }}
            />
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="btn-save"
                onClick={onSaveIsland}
                aria-label="保存 TXT 存档"
                title="下载当前建模数据为 TXT 文件"
                className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] sm:px-3 ${inkLineBtn}`}
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>保存</span>
              </button>
              <button
                type="button"
                data-testid="btn-load"
                onClick={() => fileInputRef.current?.click()}
                aria-label="加载 TXT 存档"
                title="选择 TXT 文件并加载建模数据"
                className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] sm:px-3 ${inkLineBtn}`}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>加载</span>
              </button>
            </div>

            {/* 随机岛屿 / 清空 */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRandomIsland}
                aria-label="随机生成新岛屿"
                title="随机重生成一座江南水乡"
                className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] sm:px-3 ${inkLineBtn}`}
              >
                <Shuffle className="h-3.5 w-3.5 shrink-0" />
                <span>随机</span>
              </button>

              <button
                type="button"
                data-testid="btn-clear"
                onClick={onClearIsland}
                aria-label="清空"
                title="清空全部建筑（可撤销）"
                className="silk-btn flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] text-[#3A3024] hover:text-[#9E311E] sm:px-3"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>清空</span>
              </button>
            </div>
          </div>

          {/* 极淡操作题注 */}
          <p className="weather-chip hidden rounded-[2px] px-2.5 py-0.5 text-[11px] tracking-[0.12em] text-[#2A2218]/80 sm:block">
            左键点水筑屋 · 右键拆除 · 拖拽旋转 · 中键平移 · F/双击水面复位 · Ctrl+Z 撤销
          </p>
      </div>
    </div>
  );
};
