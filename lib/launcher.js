import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { isValidConversationId } from './agy-data.js';

function assertValidDirectory(projectPath) {
  if (!projectPath || typeof projectPath !== 'string') {
    throw new Error('项目路径不能为空');
  }
  if (!fs.existsSync(projectPath)) {
    throw new Error(`目录不存在: ${projectPath}`);
  }
  const stat = fs.statSync(projectPath);
  if (!stat.isDirectory()) {
    throw new Error(`路径不是文件夹: ${projectPath}`);
  }
}

/**
 * Launch Windows Terminal in the given directory and run agy (either resume by ID or new session).
 */
export function launchWindowsTerminal({ projectPath, conversationId = '' }) {
  assertValidDirectory(projectPath);

  let agyCommand = 'agy';
  if (conversationId) {
    if (!isValidConversationId(conversationId)) {
      throw new Error('无效的会话 ID');
    }
    agyCommand = `agy -r ${conversationId}`;
  }

  const args = ['-d', projectPath, 'pwsh', '-NoExit', '-Command', agyCommand];
  const child = spawn('wt.exe', args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return {
    command: `wt.exe -d "${projectPath}" pwsh -NoExit -Command "${agyCommand}"`,
  };
}

/**
 * Open the given directory in Windows File Explorer.
 */
export function openExplorer({ projectPath }) {
  assertValidDirectory(projectPath);

  const child = spawn('explorer.exe', [projectPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return {
    command: `explorer.exe "${projectPath}"`,
  };
}
