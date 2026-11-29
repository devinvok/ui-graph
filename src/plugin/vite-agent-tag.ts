import { transformAsync } from '@babel/core';
import type { Plugin } from 'vite';
import agentTag from './babel-agent-tag';

/**
 * Vite plugin: runs the tagging plugin on .tsx/.jsx files before the JSX transform,
 * so every handler element carries data-agent-id matching the manifest.
 */
export default function viteAgentTag(opts: { include?: RegExp; exclude?: RegExp } = {}): Plugin {
  const include = opts.include ?? /\.[jt]sx$/;
  const exclude = opts.exclude ?? /node_modules/;
  return {
    name: 'ui-graph-agent-tag',
    enforce: 'pre',
    async transform(code, id) {
      const file = id.split('?')[0];
      if (!include.test(file) || exclude.test(file)) return null;
      const res = await transformAsync(code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: { plugins: ['jsx', 'typescript'] },
        plugins: [agentTag],
      });
      if (!res?.code) return null;
      return { code: res.code, map: res.map ? (JSON.parse(JSON.stringify(res.map)) as never) : undefined };
    },
  };
}
