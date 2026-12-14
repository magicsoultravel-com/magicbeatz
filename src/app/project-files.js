/** Project export/import: download the open project as JSON, or validate-then-replace from a picked file. */
import { S } from './state.js';
import { reloadArrangerLanes, persist } from './project-core.js';
import { projectExportBtn, projectImportBtn, projectFileInput } from './dom.js';
import { parseProjectFile, projectFileName, stringifyProjectFile, summarizeProject } from '../state/project-file.js';
import { closeTrackPopover } from './track-popover.js';

export function createProjectFiles(deps) {
  const { transport, onTransportStopped, cancelCountIn, setPlaying, updateUndoButton, setGridNotice, refreshPatternViews } = deps;

// Project export / import

/** Clear edit + playback UI that must not survive swapping the project. */
function resetProjectUiForImport() {
  // Stop cleanly first: transport callbacks resolve against the live project.
  if (transport.isRunning()) onTransportStopped();
  else cancelCountIn();
  transport.stop();
  S.playbackUiActive = false;
  S.capturing = false;
  S.recordBuffer = [];
  setPlaying(false);
  S.queuedPatternId = null;
  S.songPlayingPatternIds = new Set();
  S.renamePatternId = null;
  S.trackPopoverId = null;
  closeTrackPopover({ notify: false });
  S.arrangePaint = null;
  S.launchPads = false;
  S.selectedCell = null;
  S.takeSnapshot = null;
  S.lastTake = null;
  S.capturePass = 0;
  S.captureNotes = 0;
  updateUndoButton();
}

/** Download every Grid + both timelines as a JSON file. */
function exportProjectFile() {
  persist();
  const name = projectFileName(S.project);
  const blob = new Blob([stringifyProjectFile(S.project)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the download a turn to start before releasing the blob URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  setGridNotice(`exported ${name}`);
}

/** Replace the open project from a user-picked JSON file. */
async function importProjectFile(file) {
  if (!file) return;
  let nextProject;
  try {
    nextProject = parseProjectFile(await file.text());
  } catch (err) {
    // Validation runs before any state changes, so a bad file is harmless.
    setGridNotice(`import failed: ${err?.message || 'unreadable file'}`, 8000);
    return;
  }
  resetProjectUiForImport();
  S.project = nextProject;
  reloadArrangerLanes();
  refreshPatternViews();
  const { grids, bars } = summarizeProject(S.project);
  setGridNotice(`imported ${grids} grid${grids === 1 ? '' : 's'} · ${bars} bars`, 6000);
}

  projectExportBtn?.addEventListener('click', exportProjectFile);
  projectImportBtn?.addEventListener('click', () => projectFileInput?.click());
  projectFileInput?.addEventListener('change', async () => {
    const [file] = projectFileInput.files || [];
    projectFileInput.value = '';
    await importProjectFile(file);
  });
  return { exportProjectFile, importProjectFile };
}
