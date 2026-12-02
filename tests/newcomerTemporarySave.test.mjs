import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { loadModule } from './helpers.mjs';
import { INITIAL_MASTER_DATA, INITIAL_NEWCOMER_SURVEY_REPORT } from '../src/types.ts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { scrollTo() {}, addEventListener() {}, removeEventListener() {}, innerWidth: 390 };
const master = { ...INITIAL_MASTER_DATA, projects: ['架空現場'], supervisors: ['架空所長'], contractors: ['架空会社'] };
const signed = 'data:image/png;base64,YQ==';
const valid = { ...structuredClone(INITIAL_NEWCOMER_SURVEY_REPORT), project: '架空現場', director: '架空所長',
  nameSei: '架空', nameMei: '作業員', furiganaSei: 'カクウ', furiganaMei: 'サギョウイン',
  birthYear: 7, birthMonth: 1, birthDay: 1, company: '架空会社', experienceYears: 0,
  jobType: '土工', address: '架空住所', phone: '000-0000-0000', emergencyContactSei: '架空',
  emergencyContactMei: '連絡先', emergencyContactRelation: 'その他', emergencyContactPhone: '000-0000-0001',
  healthCheckYear: 8, healthCheckMonth: 10, signatureDataUrl: null };
const form = { token: '77777777-7777-4777-8777-777777777777', project: valid.project, director: valid.director,
  active: true, expiresAt: Date.now() + 3600000, contractorOptions: [valid.company] };
const Wizard = (await loadModule('src/components/NewcomerSurveyWizard.tsx', {
  firebaseService: `export const getMasterData=async()=>globalThis.temporaryMaster;
    export const fetchEmployees=async()=>[];
    export const saveDraft=(...args)=>globalThis.temporarySave(...args);`,
  publicNewcomerService: `export const newSubmissionId=()=>'fake-only';
    export const submitPublicNewcomerSurvey=(...args)=>globalThis.temporaryPublicSubmit(...args);`,
  PublicEmployeeAutofill: 'export default()=>null;',
  'react-to-print': 'export const useReactToPrint=()=>()=>{};',
  SignatureCanvas: `import React from 'react';export default p=>React.createElement('button',{onClick:()=>p.onSave('${signed}')},'架空署名');`,
  NewcomerSurveyPrintLayout: 'export default()=>null;', ReportPdfButton: 'export default()=>null;',
})).default;
const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
const buttons = tree => tree.root.findAllByType('button');
const button = (tree, label) => {
  const result = buttons(tree).find(b => text(b).trim() === label);
  assert.ok(result, `Button missing: ${label}`);
  return result;
};
const step = tree => tree.root.findAllByType('h2').map(text).find(s => s.startsWith('STEP'));
async function mount(t, props = {}) {
  globalThis.temporaryMaster = master;
  globalThis.temporarySave = async () => { throw Error('Unexpected save'); };
  globalThis.temporaryPublicSubmit = async () => { throw Error('Unexpected public submission'); };
  globalThis.alert = message => globalThis.temporaryAlerts.push(message);
  globalThis.temporaryAlerts = [];
  let tree;
  await act(async () => { tree = create(React.createElement(Wizard, { onBackToMenu() {}, ...props })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  return tree;
}
const click = (tree, label) => act(async () => button(tree, label).props.onClick());

test('staff can temporarily save incomplete STEP 1 without a signature and continue editing', async t => {
  const tree = await mount(t);
  let saved;
  globalThis.temporarySave = async (...args) => { saved = args; return 'draft-one'; };
  await act(async () => {
    tree.root.findByProps({ 'data-survey-field': 'nameSei' }).props.onChange({ target: { value: '架空' } });
    button(tree, '一時保存').props.onClick();
  });
  assert.equal(saved[0], null);
  assert.equal(saved[1], 'NEWCOMER_SURVEY');
  assert.equal(saved[2].nameSei, '架空');
  assert.equal(saved[2].signatureDataUrl, null);
  assert.equal(saved[2].project, '');
  assert.equal(step(tree), 'STEP 1: 基本情報');
  assert.equal(tree.root.findAllByProps({ role: 'alert' }).length, 0);
  assert.match(text(tree.root.findByProps({ role: 'status' })), /一時保存しました/);
  assert.ok(!text(tree.root.findByProps({ role: 'status' })).includes('その後の変更は未保存'));
  assert.deepEqual(globalThis.temporaryAlerts, []);
  assert.ok(!JSON.stringify(tree.toJSON()).includes('OK（ホームへ戻る）'));
});

test('STEP 2 qualifications save immediately; subsequent saves update the same draft and resume all fields', async t => {
  const tree = await mount(t, { initialData: valid });
  const writes = [];
  globalThis.temporarySave = async (...args) => { writes.push(args); return 'draft-one'; };
  await click(tree, '次へ');
  assert.equal(step(tree), 'STEP 2: 資格');
  const checkbox = tree.root.findAllByType('input').find(n => n.props.type === 'checkbox');
  await act(async () => {
    checkbox.props.onChange({ target: { checked: true } });
    button(tree, '一時保存').props.onClick();
  });
  assert.ok(Object.values(writes[0][2].qualifications).some(v => v === true));
  await click(tree, '次へ');
  assert.equal(step(tree), 'STEP 3: 誓約・署名');
  await click(tree, '一時保存');
  assert.equal(writes[0][0], null);
  assert.equal(writes[1][0], 'draft-one');
  assert.equal(writes[1][2].signatureDataUrl, null);
  await act(async () => tree.unmount());
  const resumed = await mount(t, { initialData: writes[1][2], initialDraftId: 'draft-one' });
  assert.equal(step(resumed), 'STEP 1: 基本情報');
  for (const key of ['project', 'director', 'nameSei', 'nameMei', 'company', 'address', 'experienceYears']) {
    assert.equal(resumed.root.findByProps({ 'data-survey-field': key }).props.value, valid[key]);
  }
  await click(resumed, '次へ');
  assert.equal(resumed.root.findAllByType('input').find(n => n.props.type === 'checkbox').props.checked, true);
  const updates = [];
  globalThis.temporarySave = async (...args) => { updates.push(args); return args[0]; };
  await click(resumed, '次へ');
  await click(resumed, '保存');
  await click(resumed, 'プレビュー');
  assert.equal(updates.length, 0);
  assert.equal(globalThis.temporaryAlerts.length, 2);
  assert.ok(globalThis.temporaryAlerts.every(m => m.includes('署名がありません')));
  await click(resumed, '架空署名');
  await click(resumed, '保存');
  assert.equal(updates.length, 1);
  assert.equal(updates[0][0], 'draft-one');
  assert.equal(updates[0][2].signatureDataUrl, signed);
  assert.ok(JSON.stringify(resumed.toJSON()).includes('OK（ホームへ戻る）'));
});

test('double tapping temporary save and normal save while pending cannot create duplicates', async t => {
  const tree = await mount(t, { initialData: { ...valid, signatureDataUrl: signed } });
  await click(tree, '次へ');
  await click(tree, '次へ');
  let release, count = 0;
  globalThis.temporarySave = async () => { count++; return new Promise(resolve => { release = resolve; }); };
  const temporary = button(tree, '一時保存'), normal = button(tree, '保存');
  let pending;
  await act(async () => {
    pending = temporary.props.onClick();
    void temporary.props.onClick();
    void normal.props.onClick();
  });
  assert.equal(count, 1);
  assert.equal(button(tree, '保存中…').props.disabled, true);
  assert.equal(button(tree, '保存').props.disabled, true);
  await act(async () => { release('draft-one'); await pending; });
  assert.equal(count, 1);
});

test('an edit during saving stays unsaved and can be saved again without losing the draft ID', async t => {
  const tree = await mount(t, { initialData: valid });
  let release, saved, count = 0;
  globalThis.temporarySave = async (id, type, data) => {
    saved = { id, data }; count++;
    return count === 1 ? new Promise(resolve => { release = resolve; }) : 'draft-one';
  };
  let pending;
  await act(async () => { pending = button(tree, '一時保存').props.onClick(); });
  await act(async () => tree.root.findByProps({ 'data-survey-field': 'address' }).props.onChange({ target: { value: '変更後の架空住所' } }));
  assert.equal(button(tree, '保存中…').props.disabled, true);
  await act(async () => { release('draft-one'); await pending; });
  assert.equal(saved.data.address, valid.address);
  assert.match(text(tree.root.findByProps({ role: 'status' })), /その後の変更は未保存/);
  await click(tree, '一時保存');
  assert.equal(saved.id, 'draft-one');
  assert.equal(saved.data.address, '変更後の架空住所');
  assert.match(text(tree.root.findByProps({ role: 'status' })), /一時保存しました/);
});

test('failed temporary saves retain input, warn on leaving, and can be retried', async t => {
  let exits = 0;
  const tree = await mount(t, { onBackToMenu() { exits++; } });
  await act(async () => tree.root.findByProps({ 'data-survey-field': 'nameSei' }).props.onChange({ target: { value: '架空' } }));
  globalThis.temporarySave = async () => { throw Error('Synthetic failure'); };
  await click(tree, '一時保存');
  assert.match(text(tree.root.findByProps({ role: 'alert' })), /一時保存に失敗/);
  assert.equal(tree.root.findByProps({ 'data-survey-field': 'nameSei' }).props.value, '架空');
  const home = () => buttons(tree).find(b => b.props.onClick?.name === 'handleHomeClick');
  await act(async () => home().props.onClick());
  assert.ok(JSON.stringify(tree.toJSON()).includes('データが保存されていません'));
  assert.equal(exits, 0);
  await click(tree, '編集を続ける');
  globalThis.temporarySave = async () => 'draft-one';
  await click(tree, '一時保存');
  await act(async () => home().props.onClick());
  assert.equal(exits, 1);
});

test('temporary save waits for IME composition to commit and saves the final text once', async t => {
  const tree = await mount(t);
  const writes = [];
  globalThis.temporarySave = async (...args) => { writes.push(args); return 'draft-one'; };
  let blurred = 0;
  const input = { tagName: 'INPUT', dataset: { surveyField: 'nameSei' }, value: '', blur() { blurred++; } };
  await act(async () => tree.root.findByType('main').props.onCompositionStart({ target: input }));
  await click(tree, '一時保存');
  assert.equal(writes.length, 0);
  assert.equal(blurred, 1);
  input.value = '架空確定';
  await act(async () => tree.root.findByType('main').props.onCompositionEnd({ target: input }));
  assert.equal(writes.length, 1);
  assert.equal(writes[0][2].nameSei, '架空確定');
  assert.equal(step(tree), 'STEP 1: 基本情報');
  assert.ok(!text(tree.root.findByProps({ role: 'status' })).includes('その後の変更は未保存'));
});

test('public QR has no temporary save on any step and still requires signature before submission', async t => {
  const tree = await mount(t, { isPublicEntry: true, publicForm: form, initialData: valid });
  let submissions = 0;
  globalThis.temporaryPublicSubmit = async () => { submissions++; };
  for (let i = 1; i <= 3; i++) {
    assert.ok(!buttons(tree).some(b => text(b).trim() === '一時保存'));
    if (i < 3) await click(tree, '次へ');
  }
  await click(tree, '保存');
  assert.equal(submissions, 0);
  assert.match(globalThis.temporaryAlerts[0], /署名がありません/);
  await click(tree, '架空署名');
  await click(tree, '保存');
  assert.equal(submissions, 1);
  assert.ok(JSON.stringify(tree.toJSON()).includes('この画面を閉じてください'));
});

test('staff editing an existing public submission keeps the signature-required save path', async t => {
  const tree = await mount(t, { initialDraftId: 'public-newcomer/existing', initialData: valid });
  assert.ok(!buttons(tree).some(b => text(b).trim() === '一時保存'));
  await click(tree, '次へ');
  await click(tree, '次へ');
  await click(tree, '保存');
  assert.match(globalThis.temporaryAlerts[0], /署名がありません/);
  let saved;
  globalThis.temporarySave = async (...args) => { saved = args; return args[0]; };
  await click(tree, '架空署名');
  await click(tree, '保存');
  assert.equal(saved[0], 'public-newcomer/existing');
  assert.equal(saved[2].signatureDataUrl, signed);
});
