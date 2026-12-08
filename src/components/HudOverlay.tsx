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
} from 'lucide-react';
import {
  CANONICAL_PALETTE_IDS,
  PALETTE_CATALOG,
  normalizePaletteId,
  type PaletteId,
  type ToolMode,
} from '../game/types';
import type { BuildEnvironmentSettings } from '../render/environmentSettings';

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
}) => {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [environmentPanelOpen, setEnvironmentPanelOpen] = React.useState(false);
  const activePaletteId = normalizePaletteId(palette);
  const activePaletteSpec = PALETTE_CATALOG[activePaletteId];

  const inkLineBtn =
    'border border-[#2A2218]/30 bg-[#E3D5B8]/65 text-[#241C14] hover:border-[#2A2218]/60 hover:bg-[#E3D5B8]/88';
  const popoverSurface =
    'border border-[#2A2218]/28 bg-[#E6D9BE]/94 text-[#2A2218] shadow-[0_10px_28px_rgba(42,34,24,0.14)]';
  const mutedText = 'text-[#5D5140]';
  const subtleDivider = 'bg-[#2A2218]/18';
  const setSunDirectionFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
    onEnvironmentSettingsChange({
      sunAzimuthDeg: x * 360 - 180,
      sunElevationDeg: 80 - y * 70,
    });
  };
  const handleDirectionKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 5;
    let azimuth = environmentSettings.sunAzimuthDeg;
    let elevation = environmentSettings.sunElevationDeg;
    if (event.key === 'ArrowLeft') azimuth -= step;
    else if (event.key === 'ArrowRight') azimuth += step;
    else if (event.key === 'ArrowUp') elevation += step;
    else if (event.key === 'ArrowDown') elevation -= step;
    else return;
    event.preventDefault();
    onEnvironmentSettingsChange({ sunAzimuthDeg: azimuth, sunElevationDeg: elevation });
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
          {/* 竖排题款与下方朱文印（落于左上绢本留白区） */}
          <div className="flex flex-col items-center gap-1.5 select-none">
            <h1
              style={{ writingMode: 'vertical-rl' }}
              className="font-editorial text-base font-semibold tracking-[0.28em] text-[#241C14] sm:text-xl"
            >
              口袋江南
            </h1>
            {/* 下钤朱文小印 */}
            <span
              aria-hidden="true"
              className="font-editorial flex h-5 w-5 items-center justify-center rounded-[2px] border border-[#C2452F] text-[10px] leading-none font-semibold text-[#C2452F] sm:h-[22px] sm:w-[22px] sm:text-[11px]"
            >
              印
            </span>
          </div>

          {/* 实时建造状态 */}
          <div className="mt-0.5 hidden items-center gap-1.5 text-[11px] tracking-[0.08em] text-[#5D5140] sm:flex">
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
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] transition-colors duration-150 ${inkLineBtn}`}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onToggleMusic}
            aria-label={musicEnabled ? '关闭背景音乐' : '开启背景音乐'}
            aria-pressed={musicEnabled}
            title={musicEnabled ? '关闭民乐背景音乐' : '开启民乐背景音乐'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] transition-colors duration-150 ${
              musicEnabled ? 'border border-[#C2452F]/55 bg-[#C2452F]/10 text-[#9E311E]' : inkLineBtn
            }`}
          >
            <Music2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setEnvironmentPanelOpen((open) => !open)}
            aria-label={environmentPanelOpen ? '关闭光照与天气设置' : '光照与天气设置'}
            aria-expanded={environmentPanelOpen}
            title="调节日光方向、雨量与雾度"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] transition-colors duration-150 ${
              environmentPanelOpen ? 'border border-[#C2452F]/55 bg-[#C2452F]/10 text-[#9E311E]' : inkLineBtn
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
            className={`flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.12em] transition-colors duration-150 sm:px-3 ${inkLineBtn}`}
          >
            <Camera className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">留影</span>
          </button>

        </div>
      </div>

      {environmentPanelOpen && (
        <section
          aria-label="光照与天气设置"
          className={`pointer-events-auto fixed top-[4.25rem] right-4 z-20 w-[min(19rem,calc(100vw-2rem))] rounded-[4px] p-3 sm:right-6 ${popoverSurface}`}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-[0.16em]">光照与天气</h2>
            <span className={`text-[10px] tracking-[0.08em] ${mutedText}`}>实时生效</span>
          </div>

          <div className="mb-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5"><Sun className="h-3.5 w-3.5" />日光方向</span>
              <span className={mutedText}>
                {Math.round(environmentSettings.sunAzimuthDeg)}° / {Math.round(environmentSettings.sunElevationDeg)}°
              </span>
            </div>
            <div
              role="group"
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
              className="relative h-24 touch-none overflow-hidden rounded-[3px] border border-[#2A2218]/28 bg-[#8BA6A2]/35 focus-visible:outline-2 focus-visible:outline-[#C2452F]"
            >
              <div aria-hidden="true" className="absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, index) => (
                  <span key={index} className="border border-[#2A2218]/10" />
                ))}
              </div>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#F8E8B4] bg-[#C2452F] shadow-[0_1px_5px_rgba(42,34,24,0.42)]"
                style={{
                  left: `${8 + ((environmentSettings.sunAzimuthDeg + 180) / 360) * 84}%`,
                  top: `${8 + ((80 - environmentSettings.sunElevationDeg) / 70) * 84}%`,
                }}
              />
            </div>
            <p className={`mt-1 text-[10px] tracking-[0.04em] ${mutedText}`}>拖动光点；方向键微调，Shift 加速</p>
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

          <label className="block">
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
              className="flex flex-wrap items-center justify-center gap-1.5 rounded-[4px] border border-[#2A2218]/22 bg-[#E3D5B8]/65 px-2.5 py-1.5 sm:gap-2 sm:px-3"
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
              className="flex items-center overflow-hidden rounded-[3px] border border-[#2A2218]/30 bg-[#E3D5B8]/65"
            >
              <button
                type="button"
                onClick={() => onSelectToolMode('build')}
                aria-pressed={toolMode === 'build'}
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap px-3 text-xs tracking-[0.14em] transition-colors duration-150 ${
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
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap px-3 text-xs tracking-[0.14em] transition-colors duration-150 ${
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
                className={`flex h-8 items-center gap-1 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] transition-colors duration-150 ${
                  canUndo
                    ? inkLineBtn
                    : 'cursor-not-allowed border border-[#2A2218]/18 bg-[#E3D5B8]/45 text-[#5D5140]/55'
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
                className={`flex h-8 items-center gap-1 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] transition-colors duration-150 ${
                  canRedo
                    ? inkLineBtn
                    : 'cursor-not-allowed border border-[#2A2218]/18 bg-[#E3D5B8]/45 text-[#5D5140]/55'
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
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] transition-colors duration-150 sm:px-3 ${inkLineBtn}`}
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
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] transition-colors duration-150 sm:px-3 ${inkLineBtn}`}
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
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.1em] transition-colors duration-150 sm:px-3 ${inkLineBtn}`}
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
                className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[3px] border border-[#2A2218]/30 bg-[#E3D5B8]/65 px-2.5 text-xs tracking-[0.1em] text-[#3A3024] transition-colors duration-150 hover:border-[#C2452F]/60 hover:bg-[#E3D5B8]/90 hover:text-[#9E311E] sm:px-3"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>清空</span>
              </button>
            </div>
          </div>

          {/* 极淡操作题注 */}
          <p className="hidden rounded-[2px] bg-[#E3D5B8]/55 px-2.5 py-0.5 text-[11px] tracking-[0.12em] text-[#2A2218]/80 sm:block">
            左键点水筑屋 · 右键拆除 · 拖拽旋转 · 中键平移 · F/双击水面复位 · Ctrl+Z 撤销
          </p>
      </div>
    </div>
  );
};
