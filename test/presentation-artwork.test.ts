import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {validatePresentation} from '../packages/core/src/presentation';

const png = readFileSync(new URL('./fixtures/application-icon.png', import.meta.url));
const source = 'data:image/png;base64,' + png.toString('base64');
const image = {type: 'image', source, alt: 'Authored artwork', width: 32, height: 32};
const packageFor = (content: unknown, slot = 'menu') => ({version: 1, name: 'Artwork', components: {[slot]: {content}}});

describe('uploaded component artwork boundary', () => {
  it('accepts an image-and-text action and detaches container layout', () => {
    const content = {type: 'button', action: 'start', children: [{type: 'row', layout: {align: 'center', justify: 'space-between', wrap: false}, children: [image, {type: 'text', text: 'Play'}]}]};
    const value = validatePresentation(packageFor(content));
    content.children[0].layout.align = 'end';
    image.alt = 'Changed after validation';
    expect(value.components.menu?.content?.children?.[0].layout).toEqual({align: 'center', justify: 'space-between', wrap: false});
    expect(value.components.menu?.content?.children?.[0].children?.[0]).toEqual({...image, alt: 'Authored artwork', fit: 'contain'});
    image.alt = 'Authored artwork';
  });
  it.each(['question', 'monitor', 'contextMenu', 'toast', 'monitorRange', 'stage', 'loading', 'error', 'licenses'])('allows passive artwork in %s without input or actions', slot => {
    expect(validatePresentation(packageFor(image, slot)).components[slot as 'question']?.content?.source).toBe(source);
    expect(() => validatePresentation(packageFor({...image, action: 'login'}, slot))).toThrow();
  });
  it.each([
    'https://example.invalid/art.png', '//example.invalid/art.png', 'blob:https://example.invalid/a',
    'javascript:alert(1)', 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64'),
    'data:image/png;base64,' + Buffer.from('<html><input></html>').toString('base64'),
    source + '\n', source.replace('base64,', 'base64, '), source + 'AAAA',
    'data:image/png;base64,' + Buffer.alloc(32769).toString('base64')
  ])('rejects external, executable, oversized or noncanonical sources: %s', value => {
    expect(() => validatePresentation(packageFor({...image, source: value}))).toThrow();
  });
  it('checks PNG bytes and checksums before any image is rendered', () => {
    const damaged = Buffer.from(png); damaged[damaged.length - 1] ^= 1;
    expect(() => validatePresentation(packageFor({...image, source: 'data:image/png;base64,' + damaged.toString('base64')}))).toThrow();
  });
  it.each([
    {width: 0}, {width: 257}, {height: 1.5}, {height: Infinity}, {alt: 'a'.repeat(201)},
    {fit: 'url(https://example.invalid)'}, {children: []}, {text: 'text'}, {onload: 'steal()'}, {layout: {align: 'end'}}
  ])('rejects invalid or executable image properties: %j', patch => {
    expect(() => validatePresentation(packageFor({...image, ...patch}))).toThrow();
  });
  it.each([
    {type: 'text', source}, {type: 'button', action: 'start', width: 20},
    {type: 'row', layout: {align: 'url(x)'}}, {type: 'column', layout: {wrap: true}},
    {type: 'row', layout: {wrap: 'true'}}, {type: 'row', layout: {justify: 'fixed'}},
    {type: 'row', layout: {position: 'fixed'}},
    {type: 'button', action: 'start', children: [{type: 'column', children: [{type: 'button', action: 'login'}]}]}
  ])('does not turn layout or button composition into arbitrary CSS/actions: %j', content => {
    expect(() => validatePresentation(packageFor(content))).toThrow();
  });
});
