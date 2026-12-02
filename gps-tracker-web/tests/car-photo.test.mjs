import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create } from 'react-test-renderer';
import { transform } from 'esbuild';
import * as photos from '../src/lib/carPhoto.js';
import * as catalog from '../src/lib/carCatalog.js';
import { projectFleetAssets } from '../src/lib/fleetAssets.js';

test('stock photos match the model, have a local file and credit, and never inherit a SIM photo', async () => {
  const credits = await readFile(new URL('../public/car-images/credits.html', import.meta.url), 'utf8');
  const samples = ['현대 그랜저', '기아 K5', '쏘나타 DN8', 'Genesis G80', '투싼', 'IONIQ 5', 'K8',
    '아반떼 CN7', '쏘렌토', '현대포터Ⅱ', '현대 마이티', 'Bongo3'];
  const ids = samples.map(photos.stockPhotoId);
  assert.equal(new Set(ids).size, 12);
  for (const id of ids) {
    const image = await readFile(new URL('../public/car-images/' + id + '.jpg', import.meta.url));
    assert.equal(image.readUInt16BE(), 0xffd8);
    assert.ok(credits.includes('id="' + id + '"'));
  }
  for (const model of ['GV80', 'G800', 'K50', '아이오닉 50', '폭스바겐 트랜스포터', '', null]) {
    assert.equal(photos.stockPhotoId(model), undefined);
  }
  const asset = { id: 2, car_model: 'K5', bindings: [{ is_primary: true, device_id: 9 }] };
  assert.equal(projectFleetAssets([asset], [{ id: 9, car_image_url: 'device-private' }])[0].car_image_url, null);
});

async function component(path, modules, globals = {}) {
  const context = vm.createContext({ AbortController, ...globals });
  const code = await readFile(new URL('../src/components/' + path, import.meta.url), 'utf8');
  const compiled = await transform(code, { loader: 'jsx', jsx: 'automatic', format: 'esm' });
  const m = new vm.SourceTextModule(compiled.code, { context });
  await m.link(name => {
    const exports = { react: React, 'react/jsx-runtime': jsx, ...modules }[name];
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await m.evaluate();
  return m.namespace.default;
}

test('authorised uploads win; changing vehicles cancels late photos and revokes blob URLs', async t => {
  const requests = [], revoked = [];
  const get = (service, id, { signal }) => new Promise((resolve, reject) => requests.push({ service, id, signal, resolve, reject }));
  const api = { getFleetPhoto: (...args) => get('fleet', ...args), getCarImage: (...args) => get('device', ...args) };
  const CarImage = await component('CarImage.jsx', {
    '../api': { api }, '../lib/carPhoto': photos, './CarImage.css': {},
    './Icon': { default: () => null }, './CarPhotoCredits': { default: () => React.createElement('a', {}, '출처') },
  }, { URL: { createObjectURL: blob => 'blob:' + blob, revokeObjectURL: url => revoked.push(url) } });
  const view = props => React.createElement(CarImage, { model: 'K5', showCredit: true, ...props });
  let r;
  await act(() => { r = create(view({})); });
  t.after(() => act(() => r.unmount()));
  const images = () => r.root.findAllByType('img').map(i => i.props.src);
  assert.deepEqual(images(), ['/car-images/k5.jpg']);
  assert.equal(requests.length, 0);
  const update = props => act(() => r.update(view(props)));
  await update({ vehicleId: 1, deviceId: 11, version: 'v1' });
  assert.deepEqual(images(), []);
  await update({ vehicleId: 2, version: 'v2' });
  assert.ok(requests[0].signal.aborted);
  await act(async () => { requests[0].resolve('stale'); requests[1].resolve('current'); });
  assert.deepEqual(images(), ['blob:current']);
  assert.equal(r.root.findAllByType('a').length, 0);
  await act(() => r.root.findByType('img').props.onError());
  assert.deepEqual(images(), ['/car-images/k5.jpg']);
  await update({ deviceId: 11, version: 'v3' });
  assert.deepEqual(revoked, ['blob:current']);
  assert.deepEqual(requests.map(x => [x.service, x.id]), [['fleet', 1], ['fleet', 2], ['device', 11]]);
  await act(async () => requests[2].reject(Error('unavailable')));
  assert.deepEqual(images(), ['/car-images/k5.jpg']);
  await act(() => r.root.findByType('img').props.onError());
  assert.deepEqual(images(), []);
  await update({ model: 'K8' });
  assert.deepEqual(images(), ['/car-images/k8.jpg']);
});

test('model picker preserves legacy free text and accepts unlisted trims', async t => {
  const Field = await component('business/CarModelField.jsx', {
    '../ui': { FormField: ({ children }) => children, Input: 'input', Select: 'select' },
    '../../lib/carCatalog': catalog,
  });
  const saved = [];
  function Form() {
    const [value, set] = React.useState('기존 수기 차종');
    return React.createElement(Field, { value, onChange: v => { saved.push(v); set(v); } });
  }
  let r;
  await act(() => { r = create(React.createElement(Form)); });
  t.after(() => act(() => r.unmount()));
  const input = () => r.root.findByType('input');
  assert.equal(input().props.value, '기존 수기 차종');
  assert.deepEqual(saved, []);
  await act(() => r.root.findByType('select').props.onChange({ target: { value: '현대' } }));
  assert.ok(r.root.findByType('datalist').findAllByType('option').some(n => n.props.value === '포터Ⅱ'));
  await act(() => input().props.onChange({ target: { value: '특장형 2' } }));
  assert.equal(saved.at(-1), '현대 특장형 2');
  await act(() => r.root.findByType('select').props.onChange({ target: { value: '' } }));
  assert.equal(input().props.value, '현대 특장형 2');
});
