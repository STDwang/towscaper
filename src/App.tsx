import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import type { AlmanacEntry } from './game/almanac';
import type { BrushGrowthMode } from './game/brushRun';
import type { SavedTownEntry } from './game/townLibrary';
import { extractShareCodeFromHash } from './game/shareCodec';
import { CANONICAL_PALETTE_IDS, DEFAULT_PALETTE_ID, type PaletteId, type ToolMode } from './game/types';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  applyEnvironmentUpdate,
  type BuildEnvironmentSettings,
} from './render/environmentSettings';
import { JiangnanEngine, type GrowthStateSnapshot } from './scene/JiangnanEngine';

const PREFS_STORAGE_KEY = 'pocket_jiangnan_prefs_v1';

interface UserPrefs {
  muted: boolean;
  musicEnabled: boolean;
  ambienceVolume: number;
  palette: PaletteId;
}

const DEFAULT_PREFS: UserPrefs = {
  muted: false,
  musicEnabled: true,
  ambienceVolume: 0.8,
  palette: DEFAULT_PALETTE_ID,
};

function loadPrefs(): UserPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_STORAGE_KEY) ?? 'null') as Partial<UserPrefs> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_PREFS;
    return {
      muted: typeof raw.muted === 'boolean' ? raw.muted : DEFAULT_PREFS.muted,
      musicEnabled: typeof raw.musicEnabled === 'boolean' ? raw.musicEnabled : DEFAULT_PREFS.musicEnabled,
      ambienceVolume:
        typeof raw.ambienceVolume === 'number' && raw.ambienceVolume >= 0 && raw.ambienceVolume <= 1
          ? raw.ambienceVolume
          : DEFAULT_PREFS.ambienceVolume,
      palette: (CANONICAL_PALETTE_IDS as readonly string[]).includes(raw.palette as string)
        ? (raw.palette as PaletteId)
        : DEFAULT_PREFS.palette,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export default function App() {
  const [initialPrefs] = useState(loadPrefs);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<JiangnanEngine | null>(null);
  const photoHintTimerRef = useRef<number | null>(null);
  const fileNoticeTimerRef = useRef<number | null>(null);
  const almanacToastTimerRef = useRef<number | null>(null);

  const [palette, setPalette] = useState<PaletteId>(initialPrefs.palette);
  const [toolMode, setToolMode] = useState<ToolMode>('build');
  const [brushLength, setBrushLength] = useState(1);
  const [brushMode, setBrushMode] = useState<BrushGrowthMode>('line');
  const [muted, setMuted] = useState(initialPrefs.muted);
  const [musicEnabled, setMusicEnabled] = useState(initialPrefs.musicEnabled);
  const [photoMode, setPhotoMode] = useState(false);
  const [flyMode, setFlyMode] = useState(false);
  const [showPhotoHint, setShowPhotoHint] = useState(false);
  const [blockCount, setBlockCount] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [fileNotice, setFileNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [environmentSettings, setEnvironmentSettings] = useState<BuildEnvironmentSettings>(
    DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  );
  const [ambienceVolume, setAmbienceVolume] = useState(initialPrefs.ambienceVolume);
  const [almanacUnlockedIds, setAlmanacUnlockedIds] = useState<string[]>([]);
  const [almanacToast, setAlmanacToast] = useState<AlmanacEntry | null>(null);
  const [libraryEntries, setLibraryEntries] = useState<SavedTownEntry[]>([]);
  const [currentLibraryId, setCurrentLibraryId] = useState<string | null>(null);
  const [growthState, setGrowthState] = useState<GrowthStateSnapshot>({
    active: false,
    progress: 1,
    remaining: 0,
    total: 0,
  });

  // Mount Three.js engine once in isolated sibling ref container so HUD state never rebuilds WebGL
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.atmosphere = 'rain';
    document.body.style.backgroundColor = '#D8CBAA';

    const engine = new JiangnanEngine(mountEl, {
      onStatsChange: ({
        blockCount: count,
        canUndo: nextCanUndo,
        canRedo: nextCanRedo,
        undoCount: nextUndoCount,
        redoCount: nextRedoCount,
      }) => {
        setBlockCount(count);
        setCanUndo(nextCanUndo);
        setCanRedo(nextCanRedo);
        setUndoCount(nextUndoCount);
        setRedoCount(nextRedoCount);
        document.body.dataset.blocks = String(count);
        document.body.dataset.canUndo = String(nextCanUndo);
        document.body.dataset.canRedo = String(nextCanRedo);
        document.body.dataset.undoCount = String(nextUndoCount);
      },
      onEnvironmentSync: (synced) => {
        setEnvironmentSettings(synced);
      },
      onAlmanacChange: (unlockedIds, newlyUnlocked) => {
        setAlmanacUnlockedIds(unlockedIds);
        document.body.dataset.almanacCount = String(unlockedIds.length);
        if (newlyUnlocked.length > 0) {
          setAlmanacToast(newlyUnlocked[0]!);
          if (almanacToastTimerRef.current) window.clearTimeout(almanacToastTimerRef.current);
          almanacToastTimerRef.current = window.setTimeout(() => setAlmanacToast(null), 4600);
        }
      },
      onFlyModeChange: (active) => {
        setFlyMode(active);
      },
      onGrowthStateChange: (state) => {
        setGrowthState(state);
      },
      onLibraryChange: (entries, currentId) => {
        setLibraryEntries(entries);
        setCurrentLibraryId(currentId);
      },
      onBrushChange: ({ length, mode }) => {
        setBrushLength(length);
        setBrushMode(mode);
      },
    });
    engineRef.current = engine;
    engine.setPalette(initialPrefs.palette, true);
    engine.setAmbienceVolume(initialPrefs.ambienceVolume);
    if (!initialPrefs.musicEnabled) engine.setMusicEnabled(false);
    if (initialPrefs.muted) engine.setMuted(true);

    // 浏览器要求用户手势后才能出声：首次点击任意位置（含 HUD 按钮）即解锁
    const unlockAudio = () => engine.unlockAudio();
    window.addEventListener('pointerdown', unlockAudio, { capture: true, once: true });
    window.addEventListener('keydown', unlockAudio, { capture: true, once: true });

    // 页面已打开时粘贴他人短链（仅 hash 变化）也能直接展开对应画卷
    const onHashChange = () => {
      const code = extractShareCodeFromHash(window.location.hash);
      if (!code) return;
      try {
        engine.loadFromShareCode(code);
        showFileNotice('已展开受赠画卷，原画卷已备份至「我的画卷」。');
      } catch {
        showFileNotice('分享短链无法识别，可能已损坏。', true);
      }
    };
    window.addEventListener('hashchange', onHashChange);

    return () => {
      window.removeEventListener('pointerdown', unlockAudio, { capture: true });
      window.removeEventListener('keydown', unlockAudio, { capture: true });
      window.removeEventListener('hashchange', onHashChange);
      if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
      if (fileNoticeTimerRef.current) window.clearTimeout(fileNoticeTimerRef.current);
      if (almanacToastTimerRef.current) window.clearTimeout(almanacToastTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    try {
      const prefs: UserPrefs = { muted, musicEnabled, ambienceVolume, palette };
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // 存储不可用（隐私模式等）时偏好仅本次会话有效
    }
  }, [muted, musicEnabled, ambienceVolume, palette]);

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Escape, F, M, B, X
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'z' && !e.shiftKey) {
          e.preventDefault();
          engineRef.current?.undo();
          return;
        }
        if (keyLower === 'y' || (keyLower === 'z' && e.shiftKey)) {
          e.preventDefault();
          engineRef.current?.redo();
          return;
        }
      }

      if (e.key === 'Escape') {
        if (photoMode) {
          setPhotoMode(false);
          engineRef.current?.setPhotoMode(false);
        } else if (flyMode) {
          engineRef.current?.exitFlyMode();
        }
      } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!flyMode) {
          e.preventDefault();
          engineRef.current?.resetCameraView();
        }
      } else if (
        ['b', 'x', 'g', 'p', 'd'].includes(e.key.toLowerCase()) &&
        !mod &&
        !e.altKey
      ) {
        if (!flyMode && !photoMode) {
          const keyMap: Record<string, ToolMode> = {
            b: 'build',
            x: 'demolish',
            g: 'garden',
            p: 'path',
            d: 'decorate',
          };
          const mode = keyMap[e.key.toLowerCase()]!;
          setToolMode(mode);
          engineRef.current?.setToolMode(mode);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => {
          const next = !prev;
          engineRef.current?.setMuted(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photoMode, flyMode]);

  const handleSelectPalette = useCallback((next: PaletteId) => {
    setPalette(next);
    engineRef.current?.setPalette(next);
  }, []);

  const handleSelectToolMode = useCallback((mode: ToolMode) => {
    setToolMode(mode);
    engineRef.current?.setToolMode(mode);
  }, []);

  const handleBrushLengthChange = useCallback((length: number) => {
    setBrushLength(length);
    engineRef.current?.setBrushLength(length);
  }, []);

  const handleBrushModeChange = useCallback((mode: BrushGrowthMode) => {
    setBrushMode(mode);
    engineRef.current?.setBrushMode(mode);
  }, []);

  const handleEnvironmentSettingsChange = useCallback((update: Partial<BuildEnvironmentSettings>) => {
    setEnvironmentSettings((current) => {
      const next = applyEnvironmentUpdate(current, update);
      engineRef.current?.setEnvironmentSettings(next);
      return next;
    });
  }, []);

  const handleAmbienceVolumeChange = useCallback((volume: number) => {
    setAmbienceVolume(volume);
    engineRef.current?.setAmbienceVolume(volume);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleMusic = useCallback(() => {
    setMusicEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setMusicEnabled(next);
      return next;
    });
  }, []);

  const handleToggleFlyMode = useCallback(() => {
    engineRef.current?.toggleFlyMode();
  }, []);

  const handleExitFlyMode = useCallback(() => {
    engineRef.current?.exitFlyMode();
  }, []);

  const handleEnterPhotoMode = useCallback(() => {
    setPhotoMode(true);
    setShowPhotoHint(true);
    engineRef.current?.setPhotoMode(true);
    if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
    photoHintTimerRef.current = window.setTimeout(() => {
      setShowPhotoHint(false);
    }, 1800);
  }, []);

  const handleExitPhotoMode = useCallback(() => {
    setPhotoMode(false);
    setShowPhotoHint(false);
    engineRef.current?.setPhotoMode(false);
  }, []);

  const showFileNotice = useCallback((message: string, isError = false) => {
    setFileNotice({ message, isError });
    if (fileNoticeTimerRef.current) window.clearTimeout(fileNoticeTimerRef.current);
    fileNoticeTimerRef.current = window.setTimeout(() => setFileNotice(null), 3600);
  }, []);

  const handleUndo = useCallback(() => {
    engineRef.current?.undo();
  }, []);

  const handleRedo = useCallback(() => {
    engineRef.current?.redo();
  }, []);

  const handleRandomIsland = useCallback(() => {
    engineRef.current?.generateRandomIsland(true);
  }, []);

  const handleSkipGrowth = useCallback(() => {
    engineRef.current?.skipGrowth();
  }, []);

  const handleClearIsland = useCallback(() => {
    engineRef.current?.clearIsland();
    if (blockCount > 0) showFileNotice('水面已清空，原画卷已存入「我的画卷」，也可撤销恢复。');
  }, [blockCount, showFileNotice]);

  const handleShareLink = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const url = engine.getShareUrl();
      const hashIndex = url.indexOf('#');
      if (hashIndex >= 0 && typeof window !== 'undefined') {
        window.history.replaceState(null, '', url.slice(hashIndex));
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
        engine.playUiTap('save');
        showFileNotice(`已复制江南短链（${url.slice(hashIndex).length} 字符），发给好友即可重现此城。`);
      } else {
        engine.playUiTap('save');
        showFileNotice('分享短链已写入浏览器地址栏，直接复制地址栏即可分享。');
      }
    } catch {
      showFileNotice('分享短链已写入地址栏，可直接复制分享。');
    }
  }, [showFileNotice]);

  const handleSaveAsNewTown = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const saved = engine.saveTownAsNew();
    if (saved) {
      showFileNotice(`已收录新卷「${saved.name}」（${saved.blockCount} 块）。`);
    } else {
      showFileNotice('当前水面上尚未筑屋，请先添几块建筑再收录。', true);
    }
  }, [showFileNotice]);

  const handleOpenLibraryTown = useCallback(
    (id: string) => {
      const ok = engineRef.current?.openLibraryTown(id);
      if (ok) showFileNotice('已展开画卷。');
    },
    [showFileNotice],
  );

  const handleRenameLibraryTown = useCallback((id: string, name: string) => {
    engineRef.current?.renameLibraryTown(id, name);
  }, []);

  const handleDeleteLibraryTown = useCallback((id: string) => {
    engineRef.current?.deleteLibraryTown(id);
  }, []);

  const handleTryAlmanacRecipe = useCallback(
    (entryId: string, name: string) => {
      const ok = engineRef.current?.loadAlmanacRecipe(entryId);
      if (ok) {
        showFileNotice(`已试搭「${name}」范例（原有画卷已自动备份至我的画卷）。`);
      }
    },
    [showFileNotice],
  );

  const handleSaveIsland = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) {
      showFileNotice('场景尚未准备好，暂时无法保存。', true);
      return;
    }

    try {
      const blob = new Blob([engine.exportIslandText()], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `口袋江南-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      engine.playUiTap('save');
      showFileNotice('建模数据已下载为 TXT。');
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showFileNotice(`保存失败：${detail}`, true);
    }
  }, [showFileNotice]);

  const handleUiTap = useCallback((variant: 'default' | 'preset' = 'default') => {
    engineRef.current?.playUiTap(variant);
  }, []);

  const handleLoadIslandFile = useCallback(
    async (file: File) => {
      const engine = engineRef.current;
      if (!engine) {
        showFileNotice('场景尚未准备好，暂时无法加载。', true);
        return;
      }

      try {
        const loaded = engine.importIslandText(await file.text());
        if (!loaded) throw new Error('文件内容无法识别为有效存档。');
        showFileNotice(`已加载「${file.name}」。`);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        showFileNotice(`加载失败：${detail}`, true);
      }
    },
    [showFileNotice],
  );

  return (
    <main className="relative h-full w-full overflow-hidden">
      {/* Isolated full-bleed WebGL canvas container (never reconciled by React HUD updates) */}
      <div
        ref={canvasMountRef}
        data-testid="jiangnan-canvas-container"
        className="fixed inset-0 h-full w-full"
      />

      {/* Minimalist Chinese HUD Overlay */}
      <HudOverlay
        palette={palette}
        toolMode={toolMode}
        brushLength={brushLength}
        brushMode={brushMode}
        muted={muted}
        musicEnabled={musicEnabled}
        photoMode={photoMode}
        flyMode={flyMode}
        showPhotoHint={showPhotoHint}
        blockCount={blockCount}
        canUndo={canUndo}
        canRedo={canRedo}
        undoCount={undoCount}
        redoCount={redoCount}
        fileNotice={fileNotice}
        environmentSettings={environmentSettings}
        ambienceVolume={ambienceVolume}
        almanacUnlockedIds={almanacUnlockedIds}
        almanacToast={almanacToast}
        libraryEntries={libraryEntries}
        currentLibraryId={currentLibraryId}
        growthState={growthState}
        onAmbienceVolumeChange={handleAmbienceVolumeChange}
        onSelectPalette={handleSelectPalette}
        onSelectToolMode={handleSelectToolMode}
        onBrushLengthChange={handleBrushLengthChange}
        onBrushModeChange={handleBrushModeChange}
        onEnvironmentSettingsChange={handleEnvironmentSettingsChange}
        onToggleMute={handleToggleMute}
        onToggleMusic={handleToggleMusic}
        onToggleFlyMode={handleToggleFlyMode}
        onExitFlyMode={handleExitFlyMode}
        onEnterPhotoMode={handleEnterPhotoMode}
        onExitPhotoMode={handleExitPhotoMode}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRandomIsland={handleRandomIsland}
        onSkipGrowth={handleSkipGrowth}
        onClearIsland={handleClearIsland}
        onSaveIsland={handleSaveIsland}
        onLoadIslandFile={handleLoadIslandFile}
        onShareLink={handleShareLink}
        onSaveAsNewTown={handleSaveAsNewTown}
        onOpenLibraryTown={handleOpenLibraryTown}
        onRenameLibraryTown={handleRenameLibraryTown}
        onDeleteLibraryTown={handleDeleteLibraryTown}
        onTryAlmanacRecipe={handleTryAlmanacRecipe}
        onDismissAlmanacToast={() => setAlmanacToast(null)}
        onUiTap={handleUiTap}
      />
    </main>
  );
}
