import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from '@babel/core';
import agentTag from '../src/plugin/babel-agent-tag';
import { extract } from '../src/extractor/extract';

const tag = (code: string) =>
  transformSync(code, { babelrc: false, configFile: false, parserOpts: { plugins: ['jsx', 'typescript'] }, plugins: [agentTag] })!.code!;

describe('babel tagging plugin', () => {
  it('adds data-agent-id as Component.handler', () => {
    const out = tag(`function Panel() { const save = () => {}; return <button onClick={save}>Save</button>; }`);
    expect(out).toContain('data-agent-id="Panel.save"');
  });

  it('numbers repeated handlers and names inline calls after the callee', () => {
    const out = tag(`function Panel() { const go = () => {}; return <div><a onClick={go}/><b onClick={go}/><i onClick={() => remove(1)}/></div>; }`);
    expect(out).toContain('data-agent-id="Panel.go"');
    expect(out).toContain('data-agent-id="Panel.go#2"');
    expect(out).toContain('data-agent-id="Panel.remove"');
  });

  it('ignores elements outside components and without handlers', () => {
    const out = tag(`const x = <div onClick={f}/>; function Panel() { return <p>hi</p>; }`);
    expect(out).not.toContain('data-agent-id');
  });

  it('does not overwrite an existing data-agent-id', () => {
    const out = tag(`function Panel() { return <button data-agent-id="mine" onClick={go}/>; }`);
    expect(out.match(/data-agent-id/g)).toHaveLength(1);
    expect(out).toContain('"mine"');
  });

  it('produces exactly the ids the extractor wrote, for every demo file', () => {
    const dir = path.resolve('demo-app/src');
    const manifest = extract(dir);
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      const ids = [...tag(src).matchAll(/data-agent-id="([^"]+)"/g)].map((x) => x[1]);
      const expected = manifest.actions.filter((a) => a.file === file).map((a) => a.id);
      expect(ids.sort()).toEqual(expected.sort());
    }
  });
});
