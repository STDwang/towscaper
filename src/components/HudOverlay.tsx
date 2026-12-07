import React from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Eraser,
  Hammer,
  Redo2,
  Shuffle,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CANONICAL_PALETTE_IDS,
  PALETTE_CATALOG,
  WONDER_CATALOG,
  normalizePaletteId,
  type PaletteId,
  type ToolMode,
  type WonderId,
  type WonderMeta,
} from '../game/types';

export interface HudOverlayProps {
  palette: PaletteId;
  toolMode: ToolMode;
  muted: boolean;
  photoMode: boolean;
  showPhotoHint: boolean;
  codexOpen: boolean;
  unlockedWonders: WonderId[];
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  viewMode: 'build' | 'tour';
  activeToast: WonderMeta | null;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onToggleMute: () => void;
  onEnterPhotoMode: () => void;
  onExitPhotoMode: () => void;
  onToggleTour: () => void;
  onToggleCodex: () => void;
  onCloseCodex: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRandomIsland: () => void;
  onClearIsland: () => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  palette,
  toolMode,
  muted,
  photoMode,
  showPhotoHint,
  codexOpen,
  unlockedWonders,
  blockCount,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  viewMode,
  activeToast,
  onSelectPalette,
  onSelectToolMode,
  onToggleMute,
  onEnterPhotoMode,
  onExitPhotoMode,
  onToggleTour,
  onToggleCodex,
  onCloseCodex,
  onUndo,
  onRedo,
  onRandomIsland,
  onClearIsland,
}) => {
  const isTour = viewMode === 'tour';
  const activePaletteId = normalizePaletteId(palette);
  const activePaletteSpec = PALETTE_CATALOG[activePaletteId];

  // 宋画册页风（搭建模式）：淡墨线框、极薄绢底透出画绢，严禁现代磨砂卡片
  // 实景入画模式保留青灰烟雨轻宣纸底，保证文字在灰雨景上可读
  const inkLineBtn = isTour
    ? 'border border-[#2E3B44]/25 bg-[#F4EFE6]/88 text-[#2E3B44] hover:bg-[#FAF6EE]'
    : 'border border-[#2A2218]/30 bg-[#E3D5B8]/65 text-[#241C14] hover:border-[#2A2218]/60 hover:bg-[#E3D5B8]/88';

  const popoverSurface = isTour
    ? 'border border-[#2E3B44]/20 bg-[#F4EFE6]/94 text-[#2E3B44] shadow-[0_8px_24px_rgba(46,59,68,0.14)]'
    : 'border border-[#2A2218]/28 bg-[#E6D9BE]/94 text-[#2A2218] shadow-[0_10px_28px_rgba(42,34,24,0.14)]';

  const mutedText = isTour ? 'text-[#5A6B73]' : 'text-[#5D5140]';
  const subtleDivider = isTour ? 'bg-[#2E3B44]/18' : 'bg-[#2A2218]/18';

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
      {/* 顶行：左侧宋画竖排题款 + 奇观图鉴；右侧朱文印章「入画」+ 淡墨线框工具 */}
      <div className="flex items-start justify-between gap-3">
        {/* 左上角：宋画册页竖排题款「口袋江南」+ 朱文印 + 轻量图鉴入口 */}
        <div className="pointer-events-auto relative flex items-start gap-3">
          {/* 竖排题款与下方朱文印（落于左上绢本留白区） */}
          <div className="flex flex-col items-center gap-1.5 select-none">
            <h1
              style={{ writingMode: 'vertical-rl' }}
              className={`font-editorial text-base font-semibold tracking-[0.28em] sm:text-xl ${
                isTour ? 'text-[#24323A] drop-shadow-[0_1px_2px_rgba(244,239,230,0.9)]' : 'text-[#241C14]'
              }`}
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

          {/* 淡墨线框：奇观图鉴 + 实时块数/撤销状态 */}
          {!isTour && (
            <div className="mt-0.5 flex flex-col items-start gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleCodex}
                  aria-expanded={codexOpen}
                  aria-label={`奇观图鉴，已解锁 ${unlockedWonders.length} / 4`}
                  className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs tracking-[0.12em] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#C2452F] ${
                    codexOpen
                      ? 'border border-[#C2452F] bg-[#C2452F]/10 text-[#9E311E]'
                      : inkLineBtn
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">奇观图鉴</span>
                  <span className="tabular-nums font-semibold">
                    {unlockedWonders.length}/4
                  </span>
                </button>

                {/* 轻量墨字实时状态（无边框卡片） */}
                <div className="hidden items-center gap-1.5 text-[11px] tracking-[0.08em] text-[#5D5140] sm:flex">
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

              {/* 展开式江南奇观图鉴 */}
              {codexOpen && (
                <div
                  role="dialog"
                  aria-label="江南奇观图鉴"
                  className={`w-[min(320px,calc(100vw-48px))] rounded-[4px] p-4 transition-all duration-200 ${popoverSurface}`}
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[#2A2218]/14 pb-2">
                    <div>
                      <h2 className="font-editorial text-sm font-semibold tracking-[0.18em]">
                        江南奇观图鉴
                      </h2>
                      <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                        顺水势筑台基与屋宇，触发拓扑奇景（当前 {blockCount} 块）
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onCloseCodex}
                      aria-label="关闭奇观图鉴"
                      className="flex h-7 w-7 items-center justify-center rounded-[2px] transition-colors hover:bg-[#2A2218]/10"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {WONDER_CATALOG.map((w) => {
                      const unlocked = unlockedWonders.includes(w.id);
                      return (
                        <div
                          key={w.id}
                          className={`flex items-start gap-3 rounded-[3px] border px-2.5 py-2 transition-colors ${
                            unlocked
                              ? 'border-[#2A2218]/20 bg-[#2A2218]/5'
                              : 'border-[#2A2218]/10 opacity-75'
                          }`}
                        >
                          <div
                            className={`font-editorial mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border text-xs font-semibold tracking-widest ${
                              unlocked
                                ? 'border-[#C2452F] bg-[#C2452F] text-[#F7F1E3]'
                                : 'border-[#2A2218]/25 text-[#7A6E5C]'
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
                                  unlocked ? 'text-[#A63420]' : mutedText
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
          )}
        </div>

        {/* 右上角：淡墨线框工具 + 朱文印章「入画」主按钮 */}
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

          {/* 主动作：一方朱文印章「入画」 / 「返回筑屋」 */}
          <button
            type="button"
            data-testid="btn-tour-toggle"
            onClick={onToggleTour}
            aria-pressed={isTour}
            title={isTour ? '返回青绿搭建模式' : '步入烟雨实景画中'}
            className={`relative flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-[3px] px-3 text-xs font-semibold tracking-[0.2em] transition-colors duration-150 sm:h-10 sm:px-3.5 sm:text-sm ${
              isTour
                ? 'border border-[#2E3B44]/35 bg-[#F4EFE6]/92 text-[#24323A] hover:bg-[#FAF6EE]'
                : 'border border-[#9E311E] bg-[#C2452F] text-[#F8F1E1] shadow-[0_2px_10px_rgba(158,49,30,0.22)] hover:bg-[#AD3A26]'
            }`}
          >
            {!isTour && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-[2px] rounded-[1px] border border-[#F8F1E1]/40"
              />
            )}
            {isTour ? (
              <>
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span>返回筑屋</span>
              </>
            ) : (
              <span>入画</span>
            )}
          </button>
        </div>
      </div>

      {/* 奇观初次解锁朱文印章提示 */}
      {!isTour && activeToast && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-seal-pop pointer-events-none fixed top-20 left-1/2 z-30 flex items-center gap-3 rounded-[4px] px-4 py-2.5 ${popoverSurface}`}
        >
          <div className="font-editorial flex h-10 w-10 shrink-0 items-center justify-center rounded-[2px] border border-[#9E311E] bg-[#C2452F] text-sm font-bold tracking-widest text-[#F8F1E1]">
            {activeToast.sealText}
          </div>
          <div className="pr-1">
            <div className="flex items-center gap-2">
              <span className="font-editorial text-sm font-semibold tracking-[0.16em]">
                邂逅奇观 · 《{activeToast.title}》
              </span>
            </div>
            <p className={`mt-0.5 text-xs ${mutedText}`}>{activeToast.subtitle}</p>
          </div>
        </div>
      )}

      {/* 底部：宋画册页颜料碟色板（12 枚三色颜料碟）与淡墨线框操作条 */}
      {!isTour ? (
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
      ) : (
        <div className="flex justify-center">
          <div
            className={`pointer-events-none rounded-[3px] px-4 py-1.5 text-xs tracking-[0.14em] ${popoverSurface}`}
          >
            烟雨游览 · 按 Esc 或点右上角「返回筑屋」继续搭建
          </div>
        </div>
      )}
    </div>
  );
};
