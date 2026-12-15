import './base.css';
import '@fontsource/anton/latin-400.css';
import './styles.css';
import './overrides.css';
import { Game } from './Game';
import type { GriptapeDebugApi } from './debug/types';

function showFatal(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  const detail = err instanceof Error && err.stack ? err.stack : '';
  console.error('[GRIPTAPE] boot failed', err);
  const existing = document.getElementById('griptape-fatal');
  if (existing) return;
  const el = document.createElement('div');
  el.id = 'griptape-fatal';
  el.setAttribute('role', 'alert');
  el.style.cssText =
    'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#171412;color:#f5ead6;font-family:Georgia,serif;padding:32px;text-align:center;';
  el.innerHTML = `
    <div style="max-width:680px">
      <div style="font-family:Impact,'Arial Narrow',sans-serif;font-size:52px;letter-spacing:2px;color:#f2b33d">GRIPTAPE</div>
      <h2 style="margin:8px 0 12px;color:#e5613f">Could not start the session.</h2>
      <p style="opacity:.85;line-height:1.5">${escapeHtml(message)}</p>
      <p style="opacity:.55;font-family:monospace;font-size:12px;white-space:pre-wrap;margin-top:16px">${escapeHtml(detail.slice(0, 1200))}</p>
      <button onclick="location.reload()" style="margin-top:18px;padding:12px 22px;background:#f2b33d;border:0;font-family:Impact,sans-serif;font-size:20px;letter-spacing:1px;cursor:pointer">RELOAD</button>
    </div>`;
  document.body.appendChild(el);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
  if (!canvas || !uiRoot) throw new Error('Missing #game-canvas or #ui-root in index.html');
  const game = new Game(canvas, uiRoot);
  await game.init();
  const api: GriptapeDebugApi = game.getDebugApi();
  window.__GRIPTAPE__ = api;
  game.start();
}

boot().catch(showFatal);

export {};
