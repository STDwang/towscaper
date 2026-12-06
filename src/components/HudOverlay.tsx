import React from 'react';
import {
  BookOpen,
  Camera,
  CloudRain,
  Eraser,
  Hammer,
  Shuffle,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  PALETTE_CATALOG,
  WONDER_CATALOG,
  type AtmosphereMode,
  type PaletteId,
  type ToolMode,
  type WonderId,
  type WonderMeta,
} from '../game/types';

export interface HudOverlayProps {
  atmosphere: AtmosphereMode;
  palette: PaletteId;
  toolMode: ToolMode;
  muted: boolean;
  photoMode: boolean;
  showPhotoHint: boolean;
  codexOpen: boolean;
  unlockedWonders: WonderId[];
  blockCount: number;
  activeToast: WonderMeta | null;
  onToggleAtmosphere: (mode: AtmosphereMode) => void;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onToggleMute: () => void;
  onEnterPhotoMode: () => void;
  onExitPhotoMode: () => void;
  onToggleCodex: () => void;
  onCloseCodex: () => void;
  onRandomIsland: () => void;
  onClearIsland: () => void;
}

const PALETTE_LIST: PaletteId[] = ['ink', 'wood', 'slate'];

export const HudOverlay: React.FC<HudOverlayProps> = ({
  atmosphere,
  palette,
  toolMode,
  muted,
  photoMode,
  showPhotoHint,
  codexOpen,
  unlockedWonders,
  blockCount,
  activeToast,
  onToggleAtmosphere,
  onSelectPalette,
  onSelectToolMode,
  onToggleMute,
  onEnterPhotoMode,
  onExitPhotoMode,
  onToggleCodex,
  onCloseCodex,
  onRandomIsland,
  onClearIsland,
}) => {
  const isNight = atmosphere === 'lantern';

  // Tactile Xuan-paper (day) vs Deep Indigo Ink (night) surfaces — strictly no backdrop-filter over WebGL
  const surfaceClass = isNight
    ? 'bg-[#121C2B]/88 text-[#F4EFE6] border border-[#F4EFE6]/16 shadow-[0_8px_28px_rgba(4,9,18,0.45)]'
    : 'bg-[#F4EFE6]/90 text-[#2E3B44] border border-[#2E3B44]/14 shadow-[0_8px_26px_rgba(46,59,68,0.12)]';

  const subtleDivider = isNight ? 'bg-[#F4EFE6]/14' : 'bg-[#2E3B44]/14';
  const mutedText = isNight ? 'text-[#B8C4D4]' : 'text-[#5A6B73]';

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
            className={`pointer-events-none fixed bottom-8 left-1/2 -translate-x-1/2 rounded-full px-4 py-1.5 text-xs tracking-wider transition-opacity duration-500 ${surfaceClass}`}
          >
            轻点屏幕恢复界面
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3.5 sm:p-5">
      {/* Top Row: Left Brand + Codex Trigger | Right Atmosphere + Audio + Photo */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* Top-Left Cluster */}
        <div className="pointer-events-auto relative flex flex-col items-start gap-2">
          <div className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 sm:gap-2.5 sm:px-4 sm:py-2 ${surfaceClass}`}>
            {/* Hand-carved Vermilion Seal Icon */}
            <span
              aria-hidden="true"
              className="font-editorial flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-[#C84B31] text-[10px] leading-none font-semibold text-[#FAF6EE] shadow-inner sm:h-6 sm:w-6 sm:text-[11px]"
            >
              印
            </span>
            <h1 className="font-editorial whitespace-nowrap text-sm font-semibold tracking-[0.1em] sm:text-lg sm:tracking-[0.12em]">
              口袋江南
            </h1>
            <span aria-hidden="true" className={`h-3.5 w-px shrink-0 sm:h-4 ${subtleDivider}`} />
            <button
              type="button"
              onClick={onToggleCodex}
              aria-expanded={codexOpen}
              aria-label={`奇观图鉴，已解锁 ${unlockedWonders.length} / 4`}
              className={`flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#C84B31] sm:gap-1.5 sm:px-2 ${
                codexOpen
                  ? isNight
                    ? 'bg-[#FFB85C]/20 text-[#FFD089]'
                    : 'bg-[#C84B31]/12 text-[#A83822]'
                  : isNight
                    ? 'text-[#D6DFEA] hover:bg-[#F4EFE6]/10'
                    : 'text-[#3B4A54] hover:bg-[#2E3B44]/8'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">奇观图鉴</span>
              <span className="tabular-nums font-semibold">
                {unlockedWonders.length}/4
              </span>
            </button>
          </div>

          {/* Expandable Wonder Codex Popover */}
          {codexOpen && (
            <div
              role="dialog"
              aria-label="江南奇观图鉴"
              className={`w-[min(320px,calc(100vw-28px))] rounded-2xl p-4 transition-all duration-200 ${surfaceClass}`}
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="font-editorial text-sm font-semibold tracking-[0.14em]">
                    江南奇观图鉴
                  </h2>
                  <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                    顺水势筑屋，触发拓扑奇景（当前 {blockCount} 栋）
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onCloseCodex}
                  aria-label="关闭奇观图鉴"
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                    isNight ? 'hover:bg-[#F4EFE6]/12' : 'hover:bg-[#2E3B44]/10'
                  }`}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                {WONDER_CATALOG.map((w) => {
                  const unlocked = unlockedWonders.includes(w.id);
                  return (
                    <div
                      key={w.id}
                      className={`flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                        isNight
                          ? unlocked
                            ? 'bg-[#F4EFE6]/9'
                            : 'bg-[#F4EFE6]/4 opacity-75'
                          : unlocked
                            ? 'bg-[#2E3B44]/6'
                            : 'bg-[#2E3B44]/3 opacity-75'
                      }`}
                    >
                      <div
                        className={`font-editorial mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[5px] border text-xs font-semibold tracking-widest ${
                          unlocked
                            ? 'border-[#C84B31] bg-[#C84B31] text-[#FAF6EE]'
                            : isNight
                              ? 'border-[#F4EFE6]/20 text-[#9AA8BA]'
                              : 'border-[#2E3B44]/20 text-[#7A8A91]'
                        }`}
                      >
                        {w.sealText}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-editorial text-sm font-semibold tracking-wider">
                            《{w.title}》
                          </span>
                          <span
                            className={`whitespace-nowrap text-[11px] ${
                              unlocked
                                ? isNight
                                  ? 'text-[#FFB85C]'
                                  : 'text-[#B4412A]'
                                : mutedText
                            }`}
                          >
                            {unlocked ? '已点亮' : '未邂逅'}
                          </span>
                        </div>
                        <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                          {unlocked ? w.subtitle : w.hint}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Top-Right Cluster: Rain/Lantern Switch, Mute, Photo Mode */}
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
          {/* Atmosphere Segmented Control */}
          <div
            role="group"
            aria-label="氛围切换"
            className={`flex items-center rounded-full p-0.5 sm:p-1 ${surfaceClass}`}
          >
            <button
              type="button"
              onClick={() => onToggleAtmosphere('rain')}
              aria-pressed={!isNight}
              className={`flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1.5 text-xs font-medium transition-colors duration-150 sm:gap-1.5 sm:px-3 ${
                !isNight
                  ? 'bg-[#3B4A54] text-[#FAF6EE]'
                  : 'text-[#B8C4D4] hover:text-[#F4EFE6]'
              }`}
            >
              <CloudRain className="h-3.5 w-3.5 shrink-0" />
              <span>烟雨</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleAtmosphere('lantern')}
              aria-pressed={isNight}
              className={`flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1.5 text-xs font-medium transition-colors duration-150 sm:gap-1.5 sm:px-3 ${
                isNight
                  ? 'bg-[#C84B31] text-[#FFF4E0]'
                  : 'text-[#5A6B73] hover:text-[#2E3B44]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>灯市</span>
            </button>
          </div>

          {/* Mute Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? '取消静音' : '静音'}
            aria-pressed={muted}
            title={muted ? '开启五声音效' : '静音'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-150 sm:h-10 sm:w-10 ${surfaceClass} ${
              isNight ? 'hover:bg-[#1E2C42]' : 'hover:bg-[#FAF6EE]'
            }`}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {/* Photo Mode Toggle */}
          <button
            type="button"
            onClick={onEnterPhotoMode}
            aria-label="拍照模式"
            title="隐藏界面，纯净留影"
            className={`flex h-9 w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-medium transition-colors duration-150 sm:h-10 sm:w-auto sm:px-3.5 ${surfaceClass} ${
              isNight ? 'hover:bg-[#1E2C42]' : 'hover:bg-[#FAF6EE]'
            }`}
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">拍照模式</span>
          </button>
        </div>
      </div>

      {/* Antique Chinese Vermilion Seal Toast on First Wonder Unlock */}
      {activeToast && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-seal-pop pointer-events-none fixed top-20 left-1/2 z-30 flex items-center gap-3 rounded-2xl px-4 py-2.5 ${surfaceClass}`}
        >
          <div className="font-editorial flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] border border-[#A03520] bg-[#C84B31] text-sm font-bold tracking-widest text-[#FAF6EE] shadow-inner">
            {activeToast.sealText}
          </div>
          <div className="pr-1">
            <div className="flex items-center gap-2">
              <span className="font-editorial text-sm font-semibold tracking-[0.14em]">
                邂逅奇观 · 《{activeToast.title}》
              </span>
            </div>
            <p className={`mt-0.5 text-xs ${mutedText}`}>{activeToast.subtitle}</p>
          </div>
        </div>
      )}

      {/* Bottom Center Capsule Control Dock */}
      <div className="flex flex-col items-center gap-1.5">
        <div
          className={`pointer-events-auto flex max-w-[96vw] flex-wrap items-center justify-center gap-1.5 rounded-3xl px-2.5 py-2 sm:flex-nowrap sm:gap-2.5 sm:rounded-full sm:px-3.5 ${surfaceClass}`}
        >
          {/* 3 Oriental Architectural Palettes */}
          <div role="group" aria-label="建筑配色" className="flex items-center gap-1">
            {PALETTE_LIST.map((pid) => {
              const spec = PALETTE_CATALOG[pid];
              const active = palette === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => onSelectPalette(pid)}
                  aria-pressed={active}
                  title={spec.name}
                  className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ${
                    active
                      ? isNight
                        ? 'bg-[#F4EFE6]/18 text-[#FAF6EE]'
                        : 'bg-[#2E3B44]/12 text-[#1F2A30]'
                      : isNight
                        ? 'text-[#B8C4D4] hover:bg-[#F4EFE6]/8'
                        : 'text-[#5A6B73] hover:bg-[#2E3B44]/6'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`relative flex h-4 w-4 shrink-0 overflow-hidden rounded-full border ${
                      active
                        ? 'border-[#C84B31] ring-1 ring-[#C84B31]'
                        : isNight
                          ? 'border-[#F4EFE6]/30'
                          : 'border-[#2E3B44]/25'
                    }`}
                  >
                    <span className="h-full w-1/2" style={{ backgroundColor: spec.swatchColors[0] }} />
                    <span className="h-full w-1/2" style={{ backgroundColor: spec.swatchColors[1] }} />
                  </span>
                  <span className="hidden md:inline">{spec.name}</span>
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className={`hidden h-5 w-px shrink-0 sm:block ${subtleDivider}`} />

          {/* Build / Demolish Segmented Toggle */}
          <div
            role="group"
            aria-label="建造与拆除模式"
            className={`flex items-center rounded-full p-0.5 ${
              isNight ? 'bg-[#0B121D]/70' : 'bg-[#2E3B44]/8'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectToolMode('build')}
              aria-pressed={toolMode === 'build'}
              className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors duration-150 ${
                toolMode === 'build'
                  ? isNight
                    ? 'bg-[#F4EFE6] text-[#121C2B]'
                    : 'bg-[#3B4A54] text-[#FAF6EE]'
                  : isNight
                    ? 'text-[#B8C4D4] hover:text-[#FAF6EE]'
                    : 'text-[#4E5E67] hover:text-[#2E3B44]'
              }`}
            >
              <Hammer className="h-3.5 w-3.5 shrink-0" />
              <span>建造</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectToolMode('demolish')}
              aria-pressed={toolMode === 'demolish'}
              className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors duration-150 ${
                toolMode === 'demolish'
                  ? 'bg-[#C84B31] text-[#FAF6EE]'
                  : isNight
                    ? 'text-[#B8C4D4] hover:text-[#FAF6EE]'
                    : 'text-[#4E5E67] hover:text-[#2E3B44]'
              }`}
            >
              <Eraser className="h-3.5 w-3.5 shrink-0" />
              <span>拆除</span>
            </button>
          </div>

          <span aria-hidden="true" className={`hidden h-5 w-px shrink-0 sm:block ${subtleDivider}`} />

          {/* Random Island & Clear All Actions */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRandomIsland}
              aria-label="随机生成新岛屿"
              title="随机重生成一座江南岛屿"
              className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 sm:px-3 ${
                isNight
                  ? 'text-[#D6DFEA] hover:bg-[#F4EFE6]/10'
                  : 'text-[#3B4A54] hover:bg-[#2E3B44]/8'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5 shrink-0" />
              <span>随机岛屿</span>
            </button>

            <button
              type="button"
              onClick={onClearIsland}
              aria-label="一键清空"
              title="清空全部建筑"
              className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 sm:px-3 ${
                isNight
                  ? 'text-[#D6DFEA] hover:bg-[#C84B31]/25 hover:text-[#FFD4C9]'
                  : 'text-[#5A6B73] hover:bg-[#C84B31]/12 hover:text-[#A83822]'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>清空</span>
            </button>
          </div>
        </div>

        {/* Quiet single-line interaction hint below dock on desktop */}
        <p
          className={`hidden text-[11px] tracking-wide sm:block ${
            isNight ? 'text-[#B8C4D4]/75' : 'text-[#3B4A54]/70'
          }`}
        >
          左键点水筑城 · 右键拆除 · 拖拽旋转缩放
        </p>
      </div>
    </div>
  );
};
