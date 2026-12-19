// node test.mjs — ShiroLib 純粋ロジック＋UI 起動の検証ゲート
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';

const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const L = sandbox.ShiroLib;

let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : (fail++, console.error('FAIL:', name)); };
const throws = (fn, name) => { try { fn(); fail++; console.error('FAIL:', name); } catch { pass++; } };

// rng
{
  const r1 = L.mulberry32(42), r2 = L.mulberry32(42);
  ok(r1() === r2() && r1() === r2(), 'mulberry32 deterministic');
  const r = L.mulberry32(1); for (let i = 0; i < 100; i++) { const v = r(); ok(v >= 0 && v < 1, 'rng range'); }
  ok(L.strSeed('shiro') === L.strSeed('shiro') && L.strSeed('a') !== L.strSeed('b'), 'strSeed');
}

// clampParams
{
  const p = L.clampParams({ height: 5, x: -1, anim: 'bogus', flip: 1, seed: 3.7 });
  ok(p.height === 1 && p.x === 0, 'clamp numeric range');
  ok(p.anim === 'idle', 'invalid anim falls back');
  ok(p.flip === true && p.seed === 3, 'flip/seed normalized');
  const d = L.clampParams(null);
  for (const k of L.NUM_KEYS) ok(d[k] >= 0 && d[k] <= 1, `default ${k} in range`);
  for (const k of L.NUM_KEYS) ok(d[k] === L.defaultParams()[k], `default ${k} matches`);
  const defaults = L.defaultParams();
  const badNumerics = [null, false, true, '', ' ', [], [0.7], {}];
  for (const v of badNumerics)
    ok(L.clampParams({ height: v }).height === defaults.height, `non-numeric height ${JSON.stringify(v)} falls back to default`);
  for (const v of badNumerics)
    ok(L.clampParams({ seed: v }).seed === defaults.seed, `non-numeric seed ${JSON.stringify(v)} falls back to default`);
  ok(L.clampParams({ height: 0.7 }).height === 0.7, 'numeric height remains accepted');
  ok(L.clampParams({ height: '0.7' }).height === 0.7, 'numeric-string height remains accepted');
  ok(L.clampParams({ height: 0 }).height === 0, 'zero height remains accepted');
  ok(L.clampParams({ height: '0' }).height === 0, 'zero numeric-string height remains accepted');
  ok(L.clampParams({ seed: 0 }).seed === 0, 'zero seed remains accepted');
  ok(L.clampParams({ seed: '3.7' }).seed === 3, 'numeric-string seed remains accepted');
  ok(L.clampParams({ height: NaN }).height === defaults.height, 'NaN height still falls back to default');
  ok(L.clampParams({ height: Infinity }).height === defaults.height, 'infinite height still falls back to default');
  const heightNullPayload = JSON.stringify({ v: 1, name: '', params: { height: null } });
  const heightNullShare = L.decodeShareLink('#s=' + Buffer.from(heightNullPayload, 'utf8').toString('base64url'));
  ok(heightNullShare.params.height === defaults.height, 'shared null height falls back to default');
  const heightNullFav = L.parseFavList(JSON.stringify([{ name: 'null-height', params: { height: null } }]))[0];
  ok(heightNullFav.params.height === defaults.height, 'favorite null height falls back to default');
}

// randomParams
{
  for (let i = 0; i < 30; i++) {
    const p = L.randomParams(L.mulberry32(i));
    for (const k of L.NUM_KEYS) ok(p[k] >= 0 && p[k] <= 1, `random ${k} in range`);
    ok(L.ANIMS.includes(p.anim), 'random anim valid');
  }
}

// presets round-trip
{
  const p = L.randomParams(L.mulberry32(7));
  const back = L.parsePreset(L.serializePreset('テスト', p));
  ok(back.name === 'テスト' && JSON.stringify(back.params) === JSON.stringify(p), 'preset round-trip');
  throws(() => L.parsePreset('{"v":2}'), 'bad version rejected');
  throws(() => L.parsePreset('not json'), 'garbage rejected');
  // params は平オブジェクトだけが正規の形。配列は typeof 'object' を素通りして
  // 既定値へ黙って変換されていたため、parseFavList の型ガードと揃えて落とす。
  throws(() => L.parsePreset('{"v":1,"name":"x","params":[]}'), 'array params (empty) rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":[1,2,3]}'), 'array params rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":[{"height":9}]}'), 'array params holding an object rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":"evil"}'), 'string params rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":7}'), 'number params rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":true}'), 'boolean params rejected');
  throws(() => L.parsePreset('{"v":1,"name":"x","params":null}'), 'null params rejected');
  throws(() => L.parseShareJson('{"v":1,"name":"x","params":[1,2,3]}'), 'share json with array params rejected');
  const list = L.parseFavList(JSON.stringify([{ name: 'a', params: p }, { bogus: 1 }, { name: 'b', params: { height: 9 } }]));
  ok(list.length === 2 && list[1].params.height === 1, 'fav list filters and clamps');
  throws(() => L.parseFavList('{}'), 'non-array fav list rejected');
  const thumbed = L.parseFavList(JSON.stringify([
    { name: 't', params: p, thumb: 'data:image/png;base64,AAAA' },
    { name: 'missing', params: p },
    { name: 'nonstring', params: p, thumb: 42 },
  ]));
  ok(thumbed[0].thumb === 'data:image/png;base64,AAAA', 'fav thumb survives round-trip');
  ok(thumbed[1].thumb === '', 'missing thumb becomes empty string');
  ok(thumbed[2].thumb === '', 'non-string thumb becomes empty string');
  const validThumb = 'data:image/jpeg;base64,' + 'A'.repeat(1024);
  const guardedThumbs = L.parseFavList(JSON.stringify([
    { name: 'external', params: p, thumb: 'https://example.test/thumb.jpg' },
    { name: 'oversize', params: p, thumb: 'data:image/jpeg;base64,' + 'A'.repeat(65536) },
    { name: 'valid', params: p, thumb: validThumb },
  ]));
  ok(guardedThumbs[0].thumb === '', 'external fav thumb URL is dropped');
  ok(guardedThumbs[1].thumb === '', 'oversize fav thumb data URL is dropped');
  ok(guardedThumbs[2].thumb === validThumb, 'valid fav thumb data URL is preserved');
  const dupParams = L.randomParams(L.mulberry32(8));
  const dupList = L.parseFavList(JSON.stringify([
    { id: 'same', name: 'first', params: dupParams },
    { id: 'same', name: 'second', params: { ...dupParams, height: 0.2 } },
    { name: 'no-id', params: { ...dupParams, height: 0.3 } },
  ]));
  ok(dupList.length === 3, 'fav duplicate-id entries are preserved');
  ok(new Set(dupList.map(f => f.id)).size === 3, 'fav duplicate and missing ids are made unique');
  ok(dupList[0].name === 'first' && dupList[1].name === 'second' && dupList[2].name === 'no-id', 'fav unique-id repair preserves names');
  const dupExpectedParams = [dupParams, { ...dupParams, height: 0.2 }, { ...dupParams, height: 0.3 }]
    .map(q => JSON.stringify(L.clampParams(q)));
  ok(dupList.every((f, i) => JSON.stringify(f.params) === dupExpectedParams[i]), 'fav unique-id repair preserves params');
  const uniqueIds = L.parseFavList(JSON.stringify([
    { id: 'alpha', name: 'a', params: dupParams },
    { id: 'beta', name: 'b', params: dupParams },
  ]));
  ok(uniqueIds[0].id === 'alpha' && uniqueIds[1].id === 'beta', 'already-unique fav ids are unchanged');
  const badParamsList = L.parseFavList(JSON.stringify([
    { name: 'string-params', params: 'evil' },
    { name: 'array-params', params: [1, 2] },
    { name: 'number-params', params: 7 },
    { name: 'boolean-params', params: true },
    { name: 'valid', params: p },
  ]));
  ok(badParamsList.length === 1 && badParamsList[0].name === 'valid', 'fav entries with non-object params are dropped');
  const objectIdList = L.parseFavList(JSON.stringify([
    { id: { nested: true }, name: 'object-id', params: p },
  ]));
  ok(objectIdList[0].id !== '[object Object]' && /^fav[0-9a-z]+$/.test(objectIdList[0].id), 'non-string fav id becomes a generated id');
  const exactId = 'x'.repeat(L.FAV_ID_MAX_LENGTH);
  const overId = 'y'.repeat(L.FAV_ID_MAX_LENGTH + 1);
  const hugeId = 'z'.repeat(10000);
  const idCapList = L.parseFavList(JSON.stringify([
    { id: 'fav0', name: 'collision-seed', params: p },
    { id: exactId, name: 'at-cap', params: p },
    { id: overId, name: 'over-cap', params: p },
    { id: hugeId, name: 'huge-id', params: p },
  ]));
  ok(idCapList.length === 4, 'fav id cap preserves every entry');
  ok(idCapList[1].id === exactId, 'fav id at the length cap is preserved');
  ok(idCapList[2].name === 'over-cap' && /^fav[0-9a-z]+$/.test(idCapList[2].id), 'fav id over the cap becomes a generated id');
  ok(idCapList[3].name === 'huge-id' && /^fav[0-9a-z]+$/.test(idCapList[3].id), 'extremely long fav id becomes a generated id');
  ok(idCapList.slice(2).every(f => f.id !== 'fav0' && f.id !== exactId), 'generated replacement fav ids avoid original ids');
  ok(new Set(idCapList.map(f => f.id)).size === idCapList.length, 'fav id cap keeps ids unique');
  const validFavThumb = 'data:image/png;base64,AAAA';
  const validFav = L.parseFavList(JSON.stringify([{ id: 'kept', name: 'valid fav', params: p, thumb: validFavThumb }]))[0];
  ok(validFav.id === 'kept' && validFav.name === 'valid fav' && validFav.thumb === validFavThumb && JSON.stringify(validFav.params) === JSON.stringify(p), 'valid fav entry is accepted unchanged');
  const overCap = L.parseFavList(JSON.stringify(Array.from({ length: 250 }, (_, i) => ({
    id: i === 0 ? 'first' : (i % 10 === 0 ? 'dup' : ''),
    name: i === 0 ? 'keep-first' : `fav-${i}`,
    params: p,
  }))));
  ok(overCap.length === 200, 'fav list is capped at 200 entries');
  ok(overCap[0].id === 'first' && overCap[0].name === 'keep-first', 'fav list cap keeps the first entry');
  ok(new Set(overCap.map(f => f.id)).size === overCap.length, 'fav list cap keeps ids unique');
  throws(() => L.parseFavList(' '.repeat(L.FAV_IMPORT_MAX_LENGTH + 1)), 'oversized fav import rejected before parse');
  const atCap = L.parseFavList(' '.repeat(L.FAV_IMPORT_MAX_LENGTH - 2) + '[]');
  ok(Array.isArray(atCap) && atCap.length === 0, 'fav import at the size cap still parses');
  ok(L.FAV_IMPORT_MAX_BYTES === L.FAV_IMPORT_MAX_LENGTH * 3, 'fav import byte cap is 3x the char cap');
  // テキスト上限は import（外部ファイル）への防御であり、アプリ自身が
  // 保存した値の復元には適用しない。上限内でもサムネイルが大きい一覧は
  // テキストが上限を超えるため、stored 指定なしでは全件落ちてしまう。
  const manyThumbs = Array.from({ length: 200 }, (_, i) => ({
    id: 'f' + i, name: 'm' + i, params: p, thumb: 'data:image/jpeg;base64,' + 'A'.repeat(8000),
  }));
  const manyThumbsJson = JSON.stringify(manyThumbs);
  ok(manyThumbsJson.length > L.FAV_IMPORT_MAX_LENGTH, 'stored fixture exceeds the import text cap');
  throws(() => L.parseFavList(manyThumbsJson), 'oversized list text rejected without the stored flag');
  const storedList = L.parseFavList(manyThumbsJson, { stored: true });
  ok(storedList.length === 200, 'stored list over the import text cap restores every entry');
}

// fav name truncation never splits a surrogate pair
{
  const p = L.randomParams(L.mulberry32(13));
  const isLoneSurrogate = (s) => [...s].some(ch => {
    const c = ch.codePointAt(0);
    return c >= 0xd800 && c <= 0xdfff;
  });
  // 59字の BMP + 絵文字1個（2ユニット）= 61ユニット。素の slice(0,60) は
  // 末尾を孤立上位サロゲートにするため、分断ユニットを落として59字になる。
  const splitName = 'A'.repeat(59) + '😀';
  const viaParse = L.parsePreset(JSON.stringify({ v: 1, name: splitName, params: p })).name;
  const viaSerialize = JSON.parse(L.serializePreset(splitName, p)).name;
  const viaFavList = L.parseFavList(JSON.stringify([{ name: splitName, params: p }]))[0].name;
  ok(viaParse.length === 59 && !isLoneSurrogate(viaParse), 'parsePreset drops the split surrogate unit');
  ok(viaSerialize.length === 59 && !isLoneSurrogate(viaSerialize), 'serializePreset drops the split surrogate unit');
  ok(viaFavList.length === 59 && !isLoneSurrogate(viaFavList), 'parseFavList drops the split surrogate unit');
  ok(L.truncateFavName(splitName).length === 59, 'truncateFavName drops the split surrogate unit');
  // 正確に60ユニットでペアが完結する名前は無傷で残る。
  const exactName = 'B'.repeat(58) + '😀';
  ok(L.truncateFavName(exactName) === exactName && exactName.length === 60, 'name ending in a complete pair is unchanged');
  ok(L.parseFavList(JSON.stringify([{ name: exactName, params: p }]))[0].name === exactName, 'parseFavList keeps the complete pair');
  // BMP のみの従来どおりの切り捨ては不変（60字で切る）。
  const bmpName = 'C'.repeat(61);
  ok(L.truncateFavName(bmpName) === 'C'.repeat(60), 'BMP-only name still truncates at 60 units');
  ok(L.truncateFavName('短い名前') === '短い名前', 'short name is unchanged');
  // JSON エスケープ経由などで入る孤立サロゲートは、先頭・中間でも落とす。
  const leadLowName = '\uDC00abc';
  ok(L.truncateFavName(leadLowName) === 'abc', 'leading lone low surrogate is dropped');
  const mixedName = 'ab\uD800cd\uDC00ef';
  ok(L.truncateFavName(mixedName) === 'abcdef', 'interior lone surrogates are dropped');
  const pairName = 'ab😀cd';
  ok(L.truncateFavName(pairName) === pairName && pairName.isWellFormed(), 'valid surrogate pair is preserved');
  ok(L.truncateFavName(splitName) === 'A'.repeat(59), 'trailing split high surrogate remains dropped');
  const malformedName = '\uDC00ab\uD800cd\uDC00';
  const malformedViaPreset = L.parsePreset(JSON.stringify({ v: 1, name: malformedName, params: p })).name;
  const malformedViaFavList = L.parseFavList(JSON.stringify([{ name: malformedName, params: p }]))[0].name;
  ok(malformedViaPreset === 'abcd' && malformedViaPreset.isWellFormed(), 'parsePreset returns a well-formed favorite name');
  ok(malformedViaFavList === 'abcd' && malformedViaFavList.isWellFormed(), 'parseFavList returns a well-formed favorite name');
}

// share link round-trip
{
  const p = L.randomParams(L.mulberry32(11));
  const shader = { id: 'aurora', paletteIdx: 3, params: [2.5, 1.1, 0.7], playing: false, speed: 2 };
  const frag = L.encodeShareLink(p, shader);
  ok(frag.startsWith('s='), 'share fragment prefix');
  ok(/^[A-Za-z0-9_-]+$/.test(frag.slice(2)), 'share fragment is base64url');
  ok(frag.length <= L.SHARE_FRAGMENT_MAX_LENGTH, 'share fragment within limit');
  const back = L.decodeShareLink('#' + frag);
  ok(JSON.stringify(back.params) === JSON.stringify(L.clampParams(p)), 'share params round-trip');
  ok(back.shader.id === 'aurora' && back.shader.paletteIdx === 3 && back.shader.playing === false && back.shader.speed === 2, 'share shader round-trip');
  ok(JSON.stringify(back.shader.params) === JSON.stringify([2.5, 1.1, 0.7]), 'share shader params round-trip');
  ok(L.decodeShareLink('https://example.test/index.html#' + frag).shader.id === 'aurora', 'share decode accepts full URL');
  const plain = L.decodeShareLink('#' + L.encodeShareLink(L.defaultParams(), null));
  ok(plain.shader.id === '' && plain.shader.speed === 1 && plain.shader.playing === true, 'share without shader gives defaults');
  ok(L.decodeShareLink('') === null && L.decodeShareLink('#section') === null && L.decodeShareLink(null) === null, 'non-share hash ignored');
  throws(() => L.decodeShareLink('#s=!!!'), 'share bad charset rejected');
  throws(() => L.decodeShareLink('#s=' + Buffer.from('{"v":2,"name":"","params":{}}').toString('base64url')), 'share bad version rejected');
  throws(() => L.decodeShareLink('#s=' + frag.slice(2, 10)), 'share truncated payload rejected');
  throws(() => L.decodeShareLink('#s=' + 'A'.repeat(L.SHARE_FRAGMENT_MAX_LENGTH)), 'share oversize fragment rejected');
  // リンクは他者からの入力: 許可リスト外と範囲外は decode 側で落とす/収める
  const rawJson = JSON.stringify({ v: 1, name: '', params: p, shader: { id: 'aqua-flow', paletteIdx: 99, params: [999, -5, 'x'], speed: 99, playing: 'yes' } });
  const dec = L.decodeShareLink('#s=' + Buffer.from(rawJson, 'utf8').toString('base64url'));
  ok(dec.shader.paletteIdx === 0 && dec.shader.speed === 3 && dec.shader.playing === true, 'share crafted shader scalars clamped');
  ok(dec.shader.params[0] === 3.0 && dec.shader.params[1] === 1.0, 'share crafted shader params clamped to preset range');
  ok(dec.shader.params[2] === 0.55, 'share non-numeric shader param falls back to default');
  const badShaderNumerics = [null, false, true, '', ' ', [], [1.5], {}];
  for (const v of badShaderNumerics) {
    ok(L.clampShaderState({ id: 'aurora', params: [v] }).params[0] === 3, `non-numeric shader param ${JSON.stringify(v)} falls back to default`);
    const crafted = JSON.stringify({ v: 1, name: '', params: p, shader: { id: 'aurora', params: [v] } });
    const decoded = L.decodeShareLink('#s=' + Buffer.from(crafted, 'utf8').toString('base64url'));
    ok(decoded.shader.params[0] === 3, `shared non-numeric shader param ${JSON.stringify(v)} falls back to default`);
  }
  ok(L.clampShaderState({ id: 'aurora', params: [1.5] }).params[0] === 1.5, 'numeric shader param remains accepted');
  ok(L.clampShaderState({ id: 'aurora', params: ['1.5'] }).params[0] === 1.5, 'numeric-string shader param remains accepted');
  ok(L.clampShaderState({ id: 'aurora', params: [0] }).params[0] === 1, 'zero shader param remains a value and clamps to range');
  ok(L.clampShaderState({ id: 'aurora', params: ['0'] }).params[0] === 1, 'zero numeric-string shader param remains a value and clamps to range');
  ok(L.clampShaderState({ id: 'aurora', params: [NaN] }).params[0] === 3, 'NaN shader param still falls back to default');
  ok(L.clampShaderState({ id: 'aurora', params: [Infinity] }).params[0] === 3, 'infinite shader param still falls back to default');
  const decBogus = L.decodeShareLink('#s=' + Buffer.from(JSON.stringify({ v: 1, name: '', params: p, shader: { id: 'bogus' } }), 'utf8').toString('base64url'));
  ok(decBogus.shader.id === '', 'share unknown shader id dropped');
  // シェーダーは装飾なので、認識できない形は未知の id と同じく既定へ落とす
  // （作品 params 本体は配列だと拒否されるが、シェーダーとは線引きが違う）。
  // 配列は typeof が 'object' になるため、明示ガードの固定としてここで押さえる。
  const shaderDefaults = JSON.stringify({ id: '', paletteIdx: 0, params: [], playing: true, speed: 1 });
  ok(JSON.stringify(L.clampShaderState([])) === shaderDefaults, 'array shader state falls back to defaults');
  ok(JSON.stringify(L.clampShaderState([1, 2, 3])) === shaderDefaults, 'filled array shader state falls back to defaults');
  ok(JSON.stringify(L.clampShaderState([{ id: 'aurora' }])) === shaderDefaults, 'array of objects shader state falls back to defaults');
  ok(JSON.stringify(L.clampShaderState('aurora')) === shaderDefaults, 'string shader state falls back to defaults like arrays do');
  const decArrShader = L.decodeShareLink('#s=' + Buffer.from(JSON.stringify({ v: 1, name: '', params: p, shader: [1, 2, 3] }), 'utf8').toString('base64url'));
  ok(JSON.stringify(decArrShader.shader) === shaderDefaults, 'share array shader dropped to defaults');
  ok(JSON.stringify(decArrShader.params) === JSON.stringify(L.clampParams(p)), 'share array shader leaves work params intact');
  throws(() => L.parseShareJson(JSON.stringify({ v: 1, name: '', params: [1], shader: [] })), 'share array params still rejected alongside array shader');
  const jp = '#s=' + Buffer.from(JSON.stringify({ v: 1, name: 'テスト作品', params: p }), 'utf8').toString('base64url');
  ok(L.decodeShareLink(jp).name === 'テスト作品', 'share utf-8 payload decodes');
  // 自前 UTF-8 デコーダはスカラ値の範囲も検証する: 範囲外（U+10FFFF 超）は
  // String.fromCodePoint の RangeError を漏らさず理由つきで落とし、
  // サロゲートの符号化は UTF-8 として無効なので受理しない（通すと lone
  // surrogate が名前へ混入する）。上限ちょうどの U+10FFFF は正規の値として通る。
  const rawPayload = nameBytes => '#s=' + Buffer.concat([
    Buffer.from('{"v":1,"name":"', 'utf8'), Buffer.from(nameBytes), Buffer.from('","params":{}}', 'utf8'),
  ]).toString('base64url');
  let outOfRangeErr = null;
  try { L.decodeShareLink(rawPayload([0xF4, 0x90, 0x80, 0x80])); } catch (e) { outOfRangeErr = e; }
  ok(outOfRangeErr && outOfRangeErr.name === 'Error'
    && outOfRangeErr.message === 'invalid utf-8 in share payload', 'share code point above U+10FFFF rejected with reason');
  throws(() => L.decodeShareLink(rawPayload([0xED, 0xA0, 0x80])), 'share utf-8 surrogate encoding rejected');
  throws(() => L.decodeShareLink(rawPayload([0xED, 0xBF, 0xBF])), 'share utf-8 low surrogate encoding rejected');
  ok(L.decodeShareLink(rawPayload([0xF4, 0x8F, 0xBF, 0xBF])).name === '\u{10FFFF}', 'share U+10FFFF boundary decodes');
  // アプリ自身が出す状態は上限に届かないことの固定: 数値は JSON 表記が
  // 最も長くなる値、seed は最大値、シェーダーは全プリセット×最大本数の
  // パラメーターで組んでも、フラグメントが上限を超えず例外にならない。
  // パラメーターが増えて上限に近づいたら、ここが先に落ちて気づける。
  const longParams = {};
  for (const k of L.NUM_KEYS) longParams[k] = 0.12345678901234567;
  longParams.seed = 4294967295; longParams.anim = 'idle'; longParams.flip = true; longParams.bgFit = 'contain';
  for (const preset of L.SHADER_PRESETS) {
    const defs = L.parseShaderParams(preset.code);
    const sp = defs.map(d => (d.min + d.max) / 3 + 0.123456789);
    let fragWorst = null, threwWorst = false;
    try { fragWorst = L.encodeShareLink(longParams, { id: preset.id, paletteIdx: 0, params: sp, playing: true, speed: 3 }); }
    catch { threwWorst = true; }
    ok(!threwWorst && fragWorst.length <= L.SHARE_FRAGMENT_MAX_LENGTH, `share worst-case state fits for preset ${preset.id}`);
  }
  let fragBare = null, threwBare = false;
  try { fragBare = L.encodeShareLink(longParams, null); } catch { threwBare = true; }
  ok(!threwBare && fragBare.length <= L.SHARE_FRAGMENT_MAX_LENGTH, 'share worst-case state fits without shader');
}

// 作品PNG: PNG の tEXt に作品状態を埋め、そこから復元する
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pngChunkList = buf => {
  const out = []; let i = 8;
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
    out.push({ type, data: buf.subarray(i + 8, i + 8 + len), crc: buf.readUInt32BE(i + 8 + len), raw: buf.subarray(i + 4, i + 8 + len) });
    i += 12 + len;
  }
  return out;
};
const pngWithWorkPayload = payload => {
  const text = 'shiro\0' + payload;
  const body = Buffer.concat([Buffer.from('tEXt', 'latin1'), Buffer.from(text, 'latin1')]);
  const chunk = Buffer.alloc(8 + body.length);
  chunk.writeUInt32BE(text.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(L.crc32(new Uint8Array(body)), 4 + body.length);
  return Buffer.concat([PNG_1X1.subarray(0, PNG_1X1.length - 12), chunk, PNG_1X1.subarray(PNG_1X1.length - 12)]);
};
{
  ok(L.crc32(Buffer.from('123456789')) === 0xCBF43926, 'crc32 check value');
  const p = { ...L.randomParams(L.mulberry32(5)), anim: 'walk' };
  const shader = { id: 'crystal', paletteIdx: 4, params: [1], playing: true, speed: 0.5 };
  const out = Buffer.from(L.embedWorkInPng(new Uint8Array(PNG_1X1), p, shader));
  const chunks = pngChunkList(out);
  ok(out.subarray(0, 8).equals(PNG_1X1.subarray(0, 8)), 'work png keeps the signature');
  ok(chunks.map(c => c.type).join(',') === 'IHDR,IDAT,tEXt,IEND', 'work chunk inserted just before IEND');
  ok(chunks.every(c => c.crc === L.crc32(c.raw)), 'every chunk crc is valid');
  if (zlib.crc32) ok(chunks.every(c => c.crc === zlib.crc32(c.raw)), 'chunk crc matches zlib');
  const t = chunks[2].data.toString('latin1');
  ok(t.startsWith('shiro\0s='), 'tEXt keyword is shiro and payload is the share fragment');
  ok(zlib.inflateSync(chunks[1].data).length === 5, 'image data untouched');
  const back = L.extractWorkFromPng(new Uint8Array(out));
  ok(JSON.stringify(back.params) === JSON.stringify(L.clampParams(p)), 'work png params round-trip');
  ok(back.shader.id === 'crystal' && back.shader.paletteIdx === 4 && back.shader.speed === 0.5, 'work png shader round-trip');
  ok(L.extractWorkFromPng(new Uint8Array(PNG_1X1)) === null, 'plain png has no work');
  ok(L.extractWorkFromPng(new Uint8Array(Buffer.from('GIF89a not a png'))) === null, 'non-png has no work');
  ok(L.extractWorkFromPng(new Uint8Array(0)) === null, 'empty file has no work');
  throws(() => L.extractWorkFromPng(new Uint8Array(out.subarray(0, out.length - 20))), 'truncated work png rejected');
  throws(() => L.embedWorkInPng(new Uint8Array(Buffer.from('nope')), p, shader), 'embedding into non-png rejected');
  const bad = Buffer.from(out); const at = bad.indexOf('shiro\0s=', 0, 'latin1') + 8; bad[at] = 0x21;
  throws(() => L.extractWorkFromPng(new Uint8Array(bad)), 'corrupt work payload rejected');
  // CRC もペイロードの境界: 1文字変わっても base64url と JSON としては
  // valid なまま意味だけ変わる mutation（ここでは height のキーが Height に
  // 化けて身長が既定へ落ちる）を、チェックサム不一致として拒否する。
  {
    const mp = L.defaultParams(); mp.height = 0.23; mp.seed = 42;
    const msh = { id: 'aurora', paletteIdx: 2, params: [2.5, 1.1, 0.7], playing: false, speed: 2 };
    const semanticBad = Buffer.from(L.embedWorkInPng(new Uint8Array(PNG_1X1), mp, msh));
    const payloadStart = semanticBad.indexOf('shiro\0s=', 0, 'latin1') + 8;
    semanticBad[payloadStart + 37] = 'i'.charCodeAt(0); // height -> Height になる既知の1文字 mutation
    const mutatedText = pngChunkList(semanticBad).find(c => c.type === 'tEXt').data.toString('latin1').slice(6);
    ok(L.decodeShareLink(mutatedText).params.height === 0.5, 'semantic payload mutation still decodes as valid json');
    let semanticErr = null;
    try { L.extractWorkFromPng(new Uint8Array(semanticBad)); } catch (e) { semanticErr = e; }
    ok(semanticErr && semanticErr.message === 'corrupt work png chunk', 'crc-mismatched semantic payload mutation rejected');
    const crcBad = Buffer.from(pngWithWorkPayload('s=' + Buffer.from(JSON.stringify({ v: 1, name: '', params: mp }), 'utf8').toString('base64url')));
    const tpos = crcBad.indexOf('tEXt', 0, 'latin1');
    const tlen = crcBad.readUInt32BE(tpos - 4);
    crcBad[tpos + 4 + tlen] ^= 1;
    throws(() => L.extractWorkFromPng(new Uint8Array(crcBad)), 'work payload with a corrupted crc rejected');
  }
  const crafted = Buffer.from(L.embedWorkInPng(new Uint8Array(PNG_1X1), { ...p, height: 9 }, { id: 'bogus' }));
  const dec = L.extractWorkFromPng(new Uint8Array(crafted));
  ok(dec.params.height === 1 && dec.shader.id === '', 'work png payload clamped like share links');
  const captureWork = fn => {
    try { return { outcome: 'accept', value: fn() }; }
    catch (e) { return { outcome: 'reject', value: e.message }; }
  };
  const shaderIsDefault = w => w.shader.id === '' && w.shader.paletteIdx === 0
    && w.shader.params.length === 0 && w.shader.playing === true && w.shader.speed === 1;
  const parityCases = [
    ['long shared name', { v: 1, name: 'N'.repeat(500), params: {} },
      w => w.name.length === 60],
    ['crafted numeric and enum values', { v: 1, name: '', params: { height: 9, x: -1, anim: 'bogus', bgFit: 'bogus', seed: -3.7, flip: 1 }, shader: { id: 'aqua-flow', paletteIdx: 99, params: [999, -5, 'x'], speed: 99, playing: 'yes' } },
      w => w.params.height === 1 && w.params.x === 0 && w.params.anim === 'idle' && w.params.bgFit === 'cover'
        && w.params.seed === 4 && w.params.flip === true && w.shader.id === 'aqua-flow'
        && w.shader.paletteIdx === 0 && JSON.stringify(w.shader.params) === JSON.stringify([3, 1, 0.55])
        && w.shader.speed === 3 && w.shader.playing === true],
    ['unknown shader', { v: 1, name: '', params: { height: 0.2 }, shader: { id: 'bogus', params: [1, 2, 3] } },
      w => shaderIsDefault(w) && w.params.height === 0.2],
    ['array shader', { v: 1, name: '', params: { height: 0.2 }, shader: [1, 2, 3] },
      w => shaderIsDefault(w) && w.params.height === 0.2],
    ['array params', { v: 1, name: '', params: [1, 2, 3] }, null],
    ['bad version', { v: 2, name: '', params: {} }, null],
  ];
  for (const [label, payload, verify] of parityCases) {
    const wire = 's=' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const viaLink = captureWork(() => L.decodeShareLink('#' + wire));
    const viaPng = captureWork(() => L.extractWorkFromPng(new Uint8Array(pngWithWorkPayload(wire))));
    ok(viaLink.outcome === viaPng.outcome, `share/png ${label} outcome matches`);
    ok(JSON.stringify(viaLink.value) === JSON.stringify(viaPng.value), `share/png ${label} validation result matches`);
    ok(!verify || (viaLink.outcome === 'accept' && viaPng.outcome === 'accept' && verify(viaLink.value) && verify(viaPng.value)), `share/png ${label} validation effect pinned`);
  }
  const paddedSharePayload = targetLength => {
    const base = JSON.stringify({ v: 1, name: '', params: {} });
    for (let pad = 0; pad < 10000; pad++) {
      const wire = 's=' + Buffer.from(base + ' '.repeat(pad), 'utf8').toString('base64url');
      if (wire.length === targetLength) return wire;
    }
    throw new Error('no padded share payload at the requested length');
  };
  const atCapWire = paddedSharePayload(L.SHARE_FRAGMENT_MAX_LENGTH);
  const overCapWire = paddedSharePayload(L.SHARE_FRAGMENT_MAX_LENGTH + 1);
  ok(L.decodeShareLink('#' + atCapWire) !== null, 'share payload at the length cap is accepted');
  ok(L.extractWorkFromPng(new Uint8Array(pngWithWorkPayload(atCapWire))) !== null, 'work payload at the length cap is accepted');
  throws(() => L.decodeShareLink('#' + overCapWire), 'share payload over the length cap rejected');
  const bigPng = pngWithWorkPayload('s=' + 'A'.repeat(L.SHARE_FRAGMENT_MAX_LENGTH + 100));
  throws(() => L.extractWorkFromPng(new Uint8Array(pngWithWorkPayload(overCapWire))), 'work payload over the length cap rejected');
  let oversizedErr = null;
  try { L.extractWorkFromPng(new Uint8Array(bigPng)); } catch (e) { oversizedErr = e; }
  ok(oversizedErr && oversizedErr.message === 'share link too long', 'oversized work payload rejected by the payload size guard');
  // 読み込み前の File.size 上限は、アプリ自身の書き出し（1280x720 stage の
  // 無圧縮理論値）を必ず収めること。上限がアプリの生成物自体を弾くよう
  // では本末転倒になるため、物差しとして固定する。
  ok(L.WORK_PNG_MAX_BYTES > 1280 * 720 * 4, 'work png size cap fits the app own export');
}

// chroma key
{
  ok(L.keyAlpha(255, 255, 255, 0, .5) === 255, 'thresh=0 keeps pure white');
  ok(L.keyAlpha(255, 255, 255, .8, 0) === 0, 'pure white keyed out');
  ok(L.keyAlpha(20, 30, 40, .5, .3) === 255, 'dark pixel opaque');
  const a = L.keyAlpha(150, 160, 170, .5, .8);
  ok(a > 0 && a < 255, 'soft edge partial alpha');
}

// pose determinism
{
  const p = L.defaultParams();
  for (const anim of L.ANIMS) {
    p.anim = anim;
    const a = L.mannequinPose(p, 1.234), b = L.mannequinPose(p, 1.234);
    ok(JSON.stringify(a) === JSON.stringify(b), `pose ${anim} deterministic`);
    for (const v of Object.values(a)) ok(Number.isFinite(v), `pose ${anim} finite`);
  }
}

// skeleton sane
{
  const p = L.defaultParams();
  const K = L.skeleton(p, L.mannequinPose(p, 0));
  for (const [key, pt] of Object.entries(K)) {
    if (!Array.isArray(pt)) continue;
    ok(pt.every(Number.isFinite), `skeleton ${key} finite`);
    ok(pt[1] >= -0.01 && pt[1] <= 1.2, `skeleton ${key} y range`);
  }
  ok(K.lAnk[1] > 0 && K.headC[1] > K.lAnk[1], 'head above ankles');
}

// drawMannequin with mock ctx: all coords finite, no throw
{
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => k === 'canvas' ? {} : (...a) => {
      for (const v of a) if (typeof v === 'number') calls.push(v);
    },
    set: () => true,
  });
  for (const anim of L.ANIMS) {
    const p = L.defaultParams(); p.anim = anim;
    L.drawMannequin(ctx, p, 2.5, 640, 600, 500);
  }
  ok(calls.length > 100, 'draw emits geometry');
  ok(calls.every(Number.isFinite), 'draw coords finite');
}

// mime picker
{
  ok(L.pickMime(() => true).ext === 'mp4', 'mp4 preferred');
  ok(L.pickMime(m => m.includes('webm')).ext === 'webm', 'webm fallback');
  ok(L.pickMime(() => false) === null, 'no support -> null');
}

// ---------- UI boot (DOM stub): 初回起動で誤った「読み込めませんでした」を出さない ----------
// UI 部は document がある場合のみ動くため、最小の DOM スタブで起動そのものを再現する。
// お気に入り読み込みの宣言順ミス（TDZ）で毎回データ破損エラーに見えた回帰の固定。
{
  const makeCtx = () => new Proxy({}, {
    get: (t, k) => {
      if (k === 'canvas') return {};
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => {};
    },
    set: () => true,
  });
  const binaryFile = bytes => ({
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  const textFile = txt => ({ ...binaryFile(Buffer.from(txt, 'utf8')), text: async () => txt });

  const boot = (initial, opts = {}) => {
    const registry = new Map();
    const makeEl = (tag) => {
      const el = {
        tagName: String(tag || 'div').toUpperCase(),
        children: [], listeners: {}, style: {}, _qs: {},
        classList: (() => {
          const set = new Set();
          return {
            toggle(c, force) { const on = force === undefined ? !set.has(c) : !!force; on ? set.add(c) : set.delete(c); return on; },
            add(c) { set.add(c); }, remove(c) { set.delete(c); }, contains: c => set.has(c),
          };
        })(),
        value: '', checked: false, title: '', src: '', href: '', download: '',
        type: '', min: '', max: '', step: '', className: '', htmlFor: '',
        width: 640, height: 600, _text: '', _html: '',
        addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        appendChild(c) { this.children.push(c); return c; },
        querySelector(sel) { return this._qs[sel] ||= makeEl('div'); },
        getContext(kind) { return opts.noWebGL && String(kind).startsWith('webgl') ? null : makeCtx(); },
        toDataURL() { return 'data:image/jpeg;base64,stub'; },
        // opts.pngBlob を渡すと toBlob がその Blob を返す（PNG書き出し経路の再現）
        toBlob(cb) { cb(opts.pngBlob !== undefined ? opts.pngBlob : null); },
        // opts.noCaptureStream を渡すと captureStream 自体が無い環境を再現する
        captureStream: opts.noCaptureStream ? undefined : function () { return {}; },
        click() {}, focus() {}, select() {},
      };
      Object.defineProperty(el, 'id', {
        get() { return this._id || ''; },
        set(v) { this._id = v; registry.set(v, this); },
      });
      Object.defineProperty(el, 'textContent', {
        get() { return this._text; },
        set(v) { this._text = String(v); },
      });
      Object.defineProperty(el, 'innerHTML', {
        get() { return this._html; },
        set(v) { this._html = String(v); if (v === '') this.children.length = 0; },
      });
      return el;
    };
    const store = new Map(Object.entries(initial || {}));
    const sb = {
      console,
      Blob: globalThis.Blob, URL: globalThis.URL, TextDecoder: globalThis.TextDecoder,
      document: {
        getElementById: id => registry.get(id) || (() => { const e = makeEl('div'); e.id = id; return e; })(),
        createElement: tag => makeEl(tag),
      },
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        // opts.quota を渡すと、保存総量が上限を超える setItem が例外を投げる
        // （ブラウザの保存容量不足の再現。未指定時は従来通り無制限）
        setItem: (k, v) => {
          v = String(v);
          if (opts.quota !== undefined) {
            let total = v.length;
            for (const [key, val] of store) if (key !== k) total += val.length;
            if (total > opts.quota) { const e = new Error('quota exceeded'); e.name = 'QuotaExceededError'; throw e; }
          }
          store.set(k, v);
        },
        removeItem: k => store.delete(k),
      },
      performance: { now: () => 0 },
      requestAnimationFrame: cb => { bootRaf.cb = cb; return 1; },
      cancelAnimationFrame: () => {},
      setTimeout: () => 0,
      clearTimeout: () => {},
      // opts.mediaRecorder を渡すとその MediaRecorder スタブで起動する
      // （未指定時は undefined = 録画 API 自体が無い環境の再現）
      MediaRecorder: opts.mediaRecorder,
      navigator: opts.navigator !== undefined ? opts.navigator : {},
      location: { hash: opts.hash || '', protocol: opts.protocol || '', href: 'https://example.test/index.html' + (opts.hash || '') },
      history: { replaceState: () => {} },
    };
    const bootRaf = { cb: null };
    // index.html に静的に存在する要素を先に実体化する（実ブラウザでは常時存在するため）
    for (const id of ['stage', 'err', 'sliders', 'sel-anim', 'sel-bgfit', 'chk-flip',
      'btn-random', 'bg-file', 'model-file', 'btn-model-reset', 'btn-bg-reset',
      'btn-png', 'btn-rec', 'btn-share', 'btn-fav', 'btn-fav-exp', 'fav-file', 'fav-bar',
      'btn-share-link', 'share-link-box', 'share-url', 'btn-copy-link', 'share-msg',
      'shared-banner', 'btn-edit-shared',
      'sel-shader', 'shader-ui', 'shader-params', 'shader-palettes', 'shader-speed', 'out-shader-speed', 'btn-shader-play'])
      sb.document.getElementById(id);
    vm.createContext(sb);
    vm.runInContext(src, sb);
    return { registry, store, raf: bootRaf };
  };

  // 新規プロファイル（保存データなし）: エラーを出さず起動し、1フレーム描画できる
  {
    const { registry, raf } = boot();
    ok(registry.get('err').textContent === '', 'fresh boot shows no favorites error');
    ok(registry.get('fav-bar').children.length === 0, 'fresh boot renders empty fav bar');
    let frameOk = true;
    try { raf.cb(); } catch { frameOk = false; }
    ok(frameOk, 'first frame renders');
  }

  // 保存済みお気に入りがある場合: 読み込めてエラーなしで表示される
  {
    const saved = JSON.stringify([{ id: 'f1', name: '保存済み', params: L.defaultParams(), thumb: '' }]);
    const { registry } = boot({ 'shiro.favs.v1': saved });
    ok(registry.get('err').textContent === '', 'saved favs boot shows no error');
    ok(registry.get('fav-bar').children.length === 1, 'saved favs are rendered');
  }

  // 本当に壊れたデータ: エラー表示は残る（握りつぶして直したことにしない）
  {
    const { registry } = boot({ 'shiro.favs.v1': '{{{broken' });
    ok(registry.get('err').textContent.includes('読み込めませんでした'), 'corrupt favs still surface an error');
  }

  // 保存値の形違い（全体）: 配列でない保存値は parseFavList が定義する正規の
  // 形ではないため、壊れたデータとしてエラー表示し、空の一覧で起動する
  for (const [label, initial] of [
    ['object', '{}'],
    ['string', '"x"'],
    ['number', '42'],
    ['boolean', 'true'],
  ]) {
    const { registry } = boot({ 'shiro.favs.v1': initial });
    ok(registry.get('err').textContent.includes('読み込めませんでした'), `stored favs ${label} surfaces an error`);
    ok(registry.get('fav-bar').children.length === 0, `stored favs ${label} renders an empty bar`);
  }

  // 保存値の形違い（要素）: 壊れた要素だけが落ち、健全な要素は残る
  {
    const saved = JSON.stringify([
      { id: 'good', name: '健全', params: L.defaultParams(), thumb: '' },
      42, 'x', null, [], { name: 42, params: {} }, { name: 'no-params' }, { name: 'array-params', params: [1, 2] },
    ]);
    const { registry } = boot({ 'shiro.favs.v1': saved });
    ok(registry.get('err').textContent === '', 'stored favs with broken elements show no error');
    ok(registry.get('fav-bar').children.length === 1, 'stored favs keep only the valid element');
  }

  // 自分で保存した一覧が import 用のテキスト上限を超えても、次回起動で
  // 全件残る（上限は外部ファイルへの防御であり、復元に適用すると正当に
  // 保存された一覧がテキストの長さだけで全件落ちてしまう）
  {
    const big = Array.from({ length: 200 }, (_, i) => ({
      id: 'f' + i, name: 'モデル ' + i, params: L.defaultParams(),
      thumb: 'data:image/jpeg;base64,' + 'A'.repeat(8000),
    }));
    const saved = JSON.stringify(big);
    ok(saved.length > L.FAV_IMPORT_MAX_LENGTH, 'stored oversized fixture exceeds the import text cap');
    const { registry } = boot({ 'shiro.favs.v1': saved });
    ok(registry.get('err').textContent === '', 'stored list over the import text cap shows no error');
    ok(registry.get('fav-bar').children.length === 200, 'stored list over the import text cap restores all entries');
  }

  // 保存→再起動の往復: 保存したお気に入りが次の起動で読み込める
  {
    const first = boot();
    first.registry.get('btn-fav').listeners.click[0]();
    first.registry.get('fav-name').value = 'テスト';
    first.registry.get('fav-form').listeners.submit[0]({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    ok(first.store.has('shiro.favs.v1') && JSON.parse(first.store.get('shiro.favs.v1'))[0].name === 'テスト', 'favorite is persisted on save');
    const second = boot(Object.fromEntries(first.store));
    ok(second.registry.get('err').textContent === '', 'reboot after save shows no error');
    ok(second.registry.get('fav-bar').children.length === 1, 'saved favorite survives reboot');
  }

  // 追加時の名前も読み込み経路と同じ 60 字に揃う: 追加経路だけ素通りすると、
  // 追加直後の表示と再起動後の読み込みで同じお気に入りの名前が変わってしまう。
  {
    const first = boot();
    first.registry.get('btn-fav').listeners.click[0]();
    first.registry.get('fav-name').value = 'あ'.repeat(100);
    first.registry.get('fav-form').listeners.submit[0]({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    const storedName = JSON.parse(first.store.get('shiro.favs.v1'))[0].name;
    ok(storedName === 'あ'.repeat(60), 'favorite name is truncated to 60 chars at add time');
    const second = boot(Object.fromEntries(first.store));
    ok(second.registry.get('fav-bar').children[0].title === storedName, 'favorite name is identical after reboot');
  }

  // 保存容量が不足して追加を保存できない場合: 変更は取り消され、画面と
  // 保存値が一致したままになる（従来は画面にだけ残り、再起動で無言で
  // 消えていた）。エラー表示は残る。
  {
    const seed = Array.from({ length: 3 }, (_, i) => ({
      id: 'f' + i, name: 'モデル ' + i, params: L.defaultParams(), thumb: 'data:image/jpeg;base64,' + 'A'.repeat(60000),
    }));
    const saved = JSON.stringify(seed);
    const quota = saved.length + 100; // 既存分は入るが追加1件の増分は入らない
    const first = boot({ 'shiro.favs.v1': saved }, { quota });
    first.registry.get('btn-fav').listeners.click[0]();
    first.registry.get('fav-name').value = '入らない追加';
    first.registry.get('fav-form').listeners.submit[0]({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    ok(first.registry.get('err').textContent.includes('保存できませんでした'), 'quota-exceeded add surfaces the save failure');
    ok(first.registry.get('fav-bar').children.length === 3, 'quota-exceeded add is rolled back on screen');
    ok(JSON.parse(first.store.get('shiro.favs.v1')).length === 3, 'quota-exceeded add leaves the stored list untouched');
    const second = boot(Object.fromEntries(first.store), { quota });
    ok(second.registry.get('fav-bar').children.length === 3, 'reboot after quota-exceeded add shows the same list');
    ok(second.registry.get('err').textContent === '', 'reboot after quota-exceeded add shows no error');
  }

  // 保存容量が不足して削除を保存できない場合: 削除も取り消される
  // （従来は画面から消えたのに再起動で復活していた）
  {
    const seed = Array.from({ length: 5 }, (_, i) => ({
      id: 'f' + i, name: 'モデル ' + i, params: L.defaultParams(), thumb: '',
    }));
    const first = boot({ 'shiro.favs.v1': JSON.stringify(seed) }, { quota: 0 });
    const bar = first.registry.get('fav-bar');
    bar.children[0].querySelector('.del').listeners.click[0]({ stopPropagation() {} });
    ok(first.registry.get('err').textContent.includes('保存できませんでした'), 'quota-exceeded delete surfaces the save failure');
    ok(first.registry.get('fav-bar').children.length === 5, 'quota-exceeded delete is rolled back on screen');
    ok(JSON.parse(first.store.get('shiro.favs.v1')).length === 5, 'quota-exceeded delete leaves the stored list untouched');
    const second = boot(Object.fromEntries(first.store), { quota: 0 });
    ok(second.registry.get('fav-bar').children.length === 5, 'reboot after quota-exceeded delete shows the same list');
  }

  // 保存容量が不足して読み込み結果を保存できない場合: 結合は取り消され、
  // 保存失敗の表示が残る（従来は err('') が失敗表示まで消していた）
  {
    const p = L.defaultParams();
    const existing = [{ id: 'existing-0', name: '既存', params: p, thumb: '' }];
    const imported = JSON.stringify([{ id: 'imported-new', name: '読み込み', params: p, thumb: '' }]);
    const { registry, store } = boot({ 'shiro.favs.v1': JSON.stringify(existing) }, { quota: 0 });
    registry.get('fav-file').listeners.change[0]({
      target: { files: [textFile(imported)], value: 'x' },
    });
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('err').textContent.includes('保存できませんでした'), 'quota-exceeded import surfaces the save failure');
    ok(registry.get('fav-bar').children.length === 1, 'quota-exceeded import is rolled back on screen');
    ok(JSON.parse(store.get('shiro.favs.v1')).length === 1, 'quota-exceeded import leaves the stored list untouched');
  }

  {
    const badBytes = Buffer.concat([
      Buffer.from('[{"name":"A', 'utf8'), Buffer.from([0xff]), Buffer.from('B","params":{}}]', 'utf8'),
    ]);
    const { registry, store } = boot();
    registry.get('fav-file').listeners.change[0]({
      target: {
        files: [{
          size: badBytes.length,
          arrayBuffer: async () => badBytes.buffer.slice(badBytes.byteOffset, badBytes.byteOffset + badBytes.byteLength),
          text: async () => new TextDecoder('utf-8').decode(badBytes),
        }],
        value: 'x',
      },
    });
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('err').textContent.includes('お気に入りファイルを読み込めませんでした'), 'invalid utf-8 favorite import is rejected');
    ok(registry.get('fav-bar').children.length === 0, 'invalid utf-8 favorite import adds nothing');
    ok(!store.has('shiro.favs.v1'), 'invalid utf-8 favorite import writes nothing');
  }

  // 読み込みで既存一覧と結合しても、保存総量を抑える件数上限は保たれる
  {
    const p = L.defaultParams();
    const existing = Array.from({ length: 200 }, (_, i) => ({ id: `existing-${i}`, name: `既存${i}`, params: p, thumb: '' }));
    const imported = JSON.stringify([{ id: 'imported-new', name: '読み込み', params: p, thumb: '' }]);
    const { registry, store } = boot({ 'shiro.favs.v1': JSON.stringify(existing) });
    registry.get('fav-file').listeners.change[0]({
      target: { files: [textFile(imported)], value: 'x' },
    });
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('fav-bar').children.length === 200, 'imported favorites keep the total count cap');
    ok(JSON.parse(store.get('shiro.favs.v1')).length === 200, 'persisted favorites keep the total count cap');
    ok(JSON.parse(store.get('shiro.favs.v1'))[0].name === '既存0', 'favorite import cap keeps existing entries first');
  }

  {
    const p = L.defaultParams();
    const existing = Array.from({ length: 200 }, (_, i) => ({ id: `existing-${i}`, name: `既存${i}`, params: p, thumb: '' }));
    const { registry, store } = boot({ 'shiro.favs.v1': JSON.stringify(existing) });
    registry.get('btn-fav').listeners.click[0]();
    registry.get('fav-name').value = '追加できない';
    registry.get('fav-form').listeners.submit[0]({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    ok(JSON.parse(store.get('shiro.favs.v1')).length === 200, 'favorite add keeps persisted count at cap');
    ok(registry.get('fav-bar').children.length === 200, 'favorite add keeps rendered count at cap');
    ok(registry.get('err').textContent.includes('200'), 'favorite add at cap explains the limit');
  }

  // 保存後にスライダーを動かしても、お気に入りは保存時点の値へ戻す
  {
    const { registry } = boot();
    registry.get('btn-fav').listeners.click[0]();
    registry.get('fav-name').value = 'テスト';
    registry.get('fav-form').listeners.submit[0]({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    const height = registry.get('sl-height');
    height.value = '0.9';
    height.listeners.input[0]();
    registry.get('fav-bar').children[0].listeners.click[0]();
    ok(Math.abs(+height.value - L.defaultParams().height) < 1e-9, 'favorite restores params captured at save time');
  }

  // 共有リンクで開く: パラメーターとシェーダーが復元され、受け手への案内が出る。
  // なお err には共有リンク由来の文言が出ないことだけを見る: スタブの WebGL は
  // シェーダーのコンパイル可否を再現できないため、実機では出ない文言が残り得る。
  {
    const p = { ...L.defaultParams(), height: 0.11, anim: 'dance' };
    const hash = '#' + L.encodeShareLink(p, { id: 'ripple', paletteIdx: 2, params: [20, 2, 3], speed: 1.5 });
    const { registry } = boot({}, { hash });
    ok(!registry.get('err').textContent.includes('共有リンク'), 'share boot has no share-link error');
    ok(Math.abs(+registry.get('sl-height').value - 0.11) < 1e-9, 'share boot restores slider');
    ok(registry.get('sel-anim').value === 'dance', 'share boot restores anim');
    ok(registry.get('sel-shader').value === 'ripple', 'share boot restores shader selection');
    ok(registry.get('shared-banner').style.display === '', 'share boot shows recipient banner');
  }

  // localStorage 由来のシェーダー状態も共有リンクと同じ範囲ルールに従う:
  // 範囲外はプリセットの [min,max] へ、非数値は既定値へ正規化されて再保存される。
  {
    const initial = JSON.stringify({ id: 'aurora', params: [999, -5, 'x'], playing: true, speed: 1 });
    const { registry, store } = boot({ 'shiro.shader.v1': initial });
    registry.get('btn-shader-play').listeners.click[0]();
    const saved = JSON.parse(store.get('shiro.shader.v1'));
    ok(JSON.stringify(saved.params) === JSON.stringify([6, 0.2, 0.4]), 'stored shader params are clamped on boot');
  }

  {
    const first = boot();
    const sel = first.registry.get('sel-shader');
    sel.value = 'aurora';
    sel.listeners.change[0]({ target: sel });
    const rear = first.registry.get('shp-2');
    rear.value = '0.9';
    rear.listeners.input[0]();
    const raw = first.store.get('shiro.shader.v1');
    ok(raw && !raw.includes('null') && JSON.stringify(JSON.parse(raw).params) === JSON.stringify([3, 0.6, 0.9]),
      'rear shader slider saves dense defaults before it');
    const second = boot(Object.fromEntries(first.store));
    ok(Math.abs(+second.registry.get('shp-0').value - 3) < 1e-6
      && Math.abs(+second.registry.get('shp-1').value - 0.6) < 1e-6
      && Math.abs(+second.registry.get('shp-2').value - 0.9) < 1e-6,
      'reboot keeps untouched shader params at defaults');
  }

  // preset が見つからない保存値では [min,max] が存在しないため、params は保持しない。
  // 1e999 は JSON.parse で Infinity になるため、JSON.stringify では作れない入力を文字列で用意する。
  {
    const initial = '{"id":"bogus","params":[1e999,-1e999,1000000000,999,0,0,0,1],"playing":true,"speed":1}';
    const { registry, store } = boot({ 'shiro.shader.v1': initial });
    registry.get('btn-shader-play').listeners.click[0]();
    const saved = JSON.parse(store.get('shiro.shader.v1'));
    ok(JSON.stringify(saved.params) === JSON.stringify([]), 'stored shader params are dropped for unknown shader id');
  }

  {
    const initial = '{"id":"","params":[1000000000,999,0,0,0,0,0,0],"playing":true,"speed":1}';
    const { registry, store } = boot({ 'shiro.shader.v1': initial });
    registry.get('btn-shader-play').listeners.click[0]();
    const saved = JSON.parse(store.get('shiro.shader.v1'));
    ok(JSON.stringify(saved.params) === JSON.stringify([]), 'stored shader params are dropped when no shader is selected');
  }

  // 保存値の形そのものが壊れている場合: loadShaderState が正規の形とするのは
  // {id, paletteIdx, params, playing, speed} の平オブジェクトだけ。それ以外
  // （配列・文字列・数値・真偽値）は clampShaderState と同じく装飾として
  // 既定へ落とす。フィールド単位の型違いも各フィールドの既定に戻る。
  // 復元結果は起動直後の UI 反映（syncShaderUI）と再保存値で観測する。
  {
    const restored = (initial) => {
      const { registry, store } = boot({ 'shiro.shader.v1': initial });
      return {
        id: registry.get('sel-shader').value,
        speed: registry.get('shader-speed').value,
        playing: registry.get('btn-shader-play').textContent === 'シェーダーを一時停止',
        paletteIdx: [...registry.get('shader-palettes').children].findIndex(x => x.classList.contains('sel')),
        save: () => { registry.get('btn-shader-play').listeners.click[0](); return JSON.parse(store.get('shiro.shader.v1')); },
      };
    };
    for (const [label, initial] of [
      ['array', '[1,2,3]'],
      ['empty array', '[]'],
      ['string', '"aurora"'],
      ['number', '42'],
      ['boolean', 'true'],
    ]) {
      const r = restored(initial);
      ok(r.id === '' && r.speed === 1 && r.playing === true && r.paletteIdx === 0,
        `stored shader ${label} falls back to defaults`);
      ok(JSON.stringify(r.save().params) === '[]', `stored shader ${label} restores no params`);
    }
    // フィールド単位の型違い: 各フィールドが個別に既定へ戻る
    {
      const r = restored(JSON.stringify({ id: 42, paletteIdx: '2', params: 'x', playing: 'yes', speed: 'fast' }));
      ok(r.id === '' && r.paletteIdx === 0 && r.playing === true && r.speed === 1,
        'stored shader wrong-typed fields fall back per field');
      ok(JSON.stringify(r.save().params) === '[]', 'stored shader wrong-typed params fall back to empty');
    }
    // speed が JSON の 1e999（parse で Infinity）でも、有限でないため既定に戻る
    {
      const r = restored('{"id":"aurora","speed":1e999}');
      ok(r.id === 'aurora' && r.speed === 1, 'stored shader infinite speed falls back to default');
    }
    // キーが欠けた平オブジェクトは、有効なフィールドだけが復元される
    {
      const r = restored(JSON.stringify({ id: 'aurora', speed: 2, paletteIdx: 2 }));
      ok(r.id === 'aurora' && r.speed === 2 && r.paletteIdx === 2 && r.playing === true,
        'stored shader partial object restores valid fields');
    }
    // 壊れた JSON は例外なく既定で起動する
    {
      const r = restored('{{{broken');
      ok(r.id === '' && r.speed === 1 && r.playing === true, 'stored shader broken json falls back to defaults');
    }
  }

  {
    const { registry, store } = boot({}, { quota: 0 });
    registry.get('sel-shader').listeners.change[0]({ target: { value: 'ripple' } });
    ok(registry.get('err').textContent === 'シェーダー設定を保存できませんでした（ブラウザの保存機能が無効になっているか、保存容量が不足している可能性があります）', 'shader selection surfaces the save failure');
    ok(!store.has('shiro.shader.v1'), 'failed shader selection save writes nothing');
    ok(registry.get('sel-shader').value === 'ripple', 'failed shader selection save keeps the transient selection');
  }

  {
    const { registry } = boot({}, { quota: 0, noWebGL: true });
    registry.get('sel-shader').listeners.change[0]({ target: { value: 'ripple' } });
    const shown = registry.get('err').textContent;
    ok(shown.includes('WebGL に未対応') && shown.includes('シェーダー設定を保存できませんでした'), 'webgl unsupported and shader save failure are both shown');
  }

  {
    const { registry, store } = boot();
    registry.get('sel-shader').listeners.change[0]({ target: { value: 'ripple' } });
    ok(store.has('shiro.shader.v1') && JSON.parse(store.get('shiro.shader.v1')).id === 'ripple', 'shader selection persists when storage works');
    ok(registry.get('err').textContent === '', 'successful shader save shows no error');
  }

  {
    const hash = '#' + L.encodeShareLink(L.defaultParams(), { id: 'ripple', paletteIdx: 2, params: [20, 2, 3], speed: 1.5 });
    const { registry, store } = boot({}, { hash, quota: 0 });
    ok(registry.get('err').textContent.includes('シェーダー設定を保存できませんでした'), 'share boot surfaces the shader save failure');
    ok(registry.get('sel-shader').value === 'ripple' && !store.has('shiro.shader.v1'), 'failed share shader save keeps only the transient selection');
  }

  // 壊れた共有リンク: エラーは出すが、通常起動して描画できる
  {
    const { registry, raf } = boot({}, { hash: '#s=!!!broken' });
    ok(registry.get('err').textContent.includes('共有リンクを読み込めませんでした'), 'corrupt share link surfaces an error');
    ok(registry.get('shared-banner').style.display !== '', 'corrupt share link shows no banner');
    let frameOk = true;
    try { raf.cb(); } catch { frameOk = false; }
    ok(frameOk, 'corrupt share link still boots and renders');
  }

  // 共有リンク生成: 現在の状態を往復できる URL がその場で手に入る
  {
    const { registry } = boot();
    registry.get('btn-share-link').listeners.click[0]();
    const url = registry.get('share-url').value;
    ok(url.includes('#s='), 'share link generated into the box');
    const back = L.decodeShareLink(url);
    ok(back && JSON.stringify(back.params) === JSON.stringify(L.clampParams(L.defaultParams())), 'generated link restores current params');
    ok(registry.get('share-link-box').style.display === '', 'share link box revealed');
  }

  // 作品PNGを開く: PNG に埋めた状態がスライダー・シェーダー選択へ戻る。情報のない PNG は案内を出す
  {
    const { registry } = boot();
    const p = { ...L.defaultParams(), height: 0.23, anim: 'wave' };
    const png = L.embedWorkInPng(new Uint8Array(PNG_1X1), p, { id: 'aurora', paletteIdx: 1, params: [], speed: 1 });
    const open = async bytes => {
      const e = { target: { files: [{ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }], value: 'x' } };
      registry.get('work-file').listeners.change[0](e);
      await new Promise(r => setTimeout(r, 0));
      return e;
    };
    const e = await open(png);
    ok(Math.abs(+registry.get('sl-height').value - 0.23) < 1e-9, 'work png restores slider');
    ok(registry.get('sel-anim').value === 'wave', 'work png restores anim');
    ok(registry.get('sel-shader').value === 'aurora', 'work png restores shader selection');
    ok(registry.get('shader-palettes').children.map(b => b.classList.contains('sel')).join() === 'false,true' + ',false'.repeat(L.SHADER_PALETTES.length - 2), 'work png moves the palette selection mark');
    ok(e.target.value === '', 'work file input is reset');
    await open(new Uint8Array(PNG_1X1));
    ok(registry.get('err').textContent.includes('作品情報が入っていません'), 'plain png explains it has no work');
    ok(Math.abs(+registry.get('sl-height').value - 0.23) < 1e-9, 'plain png leaves the current work alone');
  }

  {
    const { registry, store } = boot({}, { quota: 0 });
    const png = L.embedWorkInPng(new Uint8Array(PNG_1X1), L.defaultParams(), { id: 'aurora', paletteIdx: 1, params: [], speed: 1 });
    registry.get('work-file').listeners.change[0]({
      target: { files: [{ arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) }], value: 'x' },
    });
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('err').textContent.includes('シェーダー設定を保存できませんでした'), 'work png import surfaces the shader save failure');
    ok(registry.get('sel-shader').value === 'aurora' && !store.has('shiro.shader.v1'), 'failed work png shader save keeps only the transient selection');
  }

  // 作品PNGを開く前のサイズ検査: 巨大なファイルは arrayBuffer で読み込む
  // 前に File.size で弾き、理由を表示する（お気に入り読み込みの事前検査と
  // 同じ流儀。読み込んだ後の検証では読み込み自体の固まりを防げない）。
  {
    const { registry } = boot();
    let readAttempted = false;
    const e = {
      target: {
        files: [{
          size: L.WORK_PNG_MAX_BYTES + 1,
          arrayBuffer: async () => { readAttempted = true; throw new Error('must not be read'); },
        }],
        value: 'x',
      },
    };
    registry.get('work-file').listeners.change[0](e);
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('err').textContent.includes('作品PNGが大きすぎます'), 'oversized work png is rejected before reading');
    ok(readAttempted === false, 'oversized work png is never read');
    ok(e.target.value === '', 'oversized work file input is reset');
    // 上限ちょうどのファイルは従来どおり読み込みに進む（情報なしの案内になる）
    const atCap = {
      target: {
        files: [{
          size: L.WORK_PNG_MAX_BYTES,
          arrayBuffer: async () => PNG_1X1.buffer.slice(PNG_1X1.byteOffset, PNG_1X1.byteOffset + PNG_1X1.byteLength),
        }],
        value: 'x',
      },
    };
    registry.get('work-file').listeners.change[0](atCap);
    await new Promise(r => setTimeout(r, 0));
    ok(registry.get('err').textContent.includes('作品情報が入っていません'), 'work png at the size cap is still read');
  }

  // PNG保存: 作品情報を埋め込めなかった場合は、素の PNG のまま黙って
  // 成功させず必ず知らせる（後日開き直して初めて気づく非対称の固定）。
  // 埋め込めた場合は知らせない（通常の保存で知らせを出し続けない）。
  {
    const notPng = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const bad = boot({}, { pngBlob: notPng });
    bad.registry.get('btn-png').listeners.click[0]();
    await new Promise(r => setTimeout(r, 0));
    await new Promise(r => setTimeout(r, 0));
    ok(bad.registry.get('err').textContent.includes('作品情報を PNG に入れられなかった'), 'png export that cannot embed the work says so');
    const goodPng = new Blob([new Uint8Array(PNG_1X1)], { type: 'image/png' });
    const good = boot({}, { pngBlob: goodPng });
    good.registry.get('btn-png').listeners.click[0]();
    await new Promise(r => setTimeout(r, 0));
    await new Promise(r => setTimeout(r, 0));
    ok(good.registry.get('err').textContent === '', 'png export with the work embedded shows no notice');
  }

  // 動画録画: 失敗が利用者に伝わること。録画 API が無い環境・captureStream が
  // 無い環境・開始の例外・録画中のエラー・データなしの停止で、黙って何も起きない／
  // 録画したつもりで空ファイルが落ちる／ボタンが二度と反応しなくなる、という経路を固定する。
  {
    const downloads = [];
    const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = b => { downloads.push(b); return 'blob:stub'; };
    URL.revokeObjectURL = () => {};
    const makeRecorderClass = (behavior = {}) => {
      const instances = [];
      class FakeRecorder {
        constructor() {
          instances.push(this);
          this.state = 'inactive';
          if (behavior.throwCtor) throw new Error('recorder construction failed');
        }
        static isTypeSupported() { return behavior.supported !== false; }
        start() {
          if (behavior.throwStart) throw new Error('recorder start failed');
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          if (behavior.giveData !== false && this.ondataavailable)
            this.ondataavailable({ data: new Blob(['video']) });
          if (this.onstop) this.onstop();
        }
        fireError(error) { if (this.onerror) this.onerror({ error }); }
      }
      FakeRecorder.instances = instances;
      return FakeRecorder;
    };
    try {
      // MediaRecorder 自体が無い環境（非セキュアコンテキスト等）: 例外で
      // 終わらず、未対応の案内が出る
      {
        const { registry } = boot();
        let threw = null;
        try { registry.get('btn-rec').listeners.click[0](); } catch (e) { threw = e; }
        ok(!threw, 'rec click without MediaRecorder does not throw');
        ok(registry.get('err').textContent.includes('動画録画に未対応'), 'rec click without MediaRecorder explains unsupported');
      }
      // 対応形式が無い: 未対応の案内が出て、レコーダーは作られない
      {
        const Rec = makeRecorderClass({ supported: false });
        const { registry } = boot({}, { mediaRecorder: Rec });
        registry.get('btn-rec').listeners.click[0]();
        ok(registry.get('err').textContent.includes('動画録画に未対応'), 'rec with no supported mime explains unsupported');
        ok(Rec.instances.length === 0, 'rec with no supported mime constructs nothing');
      }
      // captureStream 自体が無い環境（MediaRecorder はある旧 Safari 等）:
      // 生成時の TypeError を拾う形だと「開始できませんでした＋ブラウザ依存の
      // 生の文言」になり未対応と伝わらないため、先に見て未対応の案内が出て、
      // レコーダーは作られず、固まらず再試行できる
      {
        const Rec = makeRecorderClass();
        const { registry } = boot({}, { mediaRecorder: Rec, noCaptureStream: true });
        let threw = null;
        try { registry.get('btn-rec').listeners.click[0](); } catch (e) { threw = e; }
        ok(!threw, 'rec click without captureStream does not throw');
        ok(registry.get('err').textContent.includes('動画録画に未対応'), 'rec without captureStream explains unsupported');
        ok(!registry.get('err').textContent.includes('録画を開始できませんでした'), 'rec without captureStream is not misreported as a start failure');
        ok(Rec.instances.length === 0, 'rec without captureStream constructs nothing');
        registry.get('btn-rec').listeners.click[0]();
        ok(registry.get('err').textContent.includes('動画録画に未対応'), 'rec without captureStream can be retried and still explains');
        ok(Rec.instances.length === 0, 'rec retry without captureStream still constructs nothing');
      }
      // レコーダーの生成が例外: クリックの外へ投げず、理由が出る
      {
        const Rec = makeRecorderClass({ throwCtor: true });
        const { registry } = boot({}, { mediaRecorder: Rec });
        let threw = null;
        try { registry.get('btn-rec').listeners.click[0](); } catch (e) { threw = e; }
        ok(!threw, 'rec construction failure does not throw out of the click');
        ok(registry.get('err').textContent.includes('録画を開始できませんでした'), 'rec construction failure is explained');
      }
      // start() が例外: 理由が出て、録画中扱いのまま固まらず再試行できる
      {
        const Rec = makeRecorderClass({ throwStart: true });
        const { registry } = boot({}, { mediaRecorder: Rec });
        let threw = null;
        try { registry.get('btn-rec').listeners.click[0](); } catch (e) { threw = e; }
        ok(!threw, 'rec start failure does not throw out of the click');
        ok(registry.get('err').textContent.includes('録画を開始できませんでした'), 'rec start failure is explained');
        registry.get('btn-rec').listeners.click[0]();
        ok(Rec.instances.length === 2, 'rec can be retried after a start failure');
      }
      // 録画中のエラー: 理由が出て、ボタンが戻り、何もダウンロードされず、
      // 後続の stop イベントでも二重に処理せず、再試行できる
      {
        downloads.length = 0;
        const Rec = makeRecorderClass();
        const { registry } = boot({}, { mediaRecorder: Rec });
        registry.get('btn-rec').listeners.click[0]();
        ok(registry.get('btn-rec').textContent === '録画中…', 'recording state is shown while recording');
        Rec.instances[0].fireError(new Error('encoder failed'));
        ok(registry.get('err').textContent.includes('録画に失敗しました'), 'recorder error is explained');
        ok(registry.get('btn-rec').textContent === '動画を保存（5秒）', 'recorder error restores the button label');
        ok(downloads.length === 0, 'recorder error downloads nothing');
        Rec.instances[0].stop();
        ok(downloads.length === 0, 'stop after error still downloads nothing');
        ok(registry.get('err').textContent.includes('録画に失敗しました'), 'stop after error keeps the failure message');
        registry.get('btn-rec').listeners.click[0]();
        ok(Rec.instances.length === 2, 'rec can be retried after a recorder error');
      }
      // 正常な録画: データのある動画がダウンロードされ、エラーは出ない
      {
        downloads.length = 0;
        const Rec = makeRecorderClass();
        const { registry } = boot({}, { mediaRecorder: Rec });
        registry.get('btn-rec').listeners.click[0]();
        Rec.instances[0].stop();
        ok(downloads.length === 1 && downloads[0].size > 0, 'successful recording downloads a non-empty video');
        ok(registry.get('err').textContent === '', 'successful recording shows no error');
        ok(registry.get('btn-rec').textContent === '動画を保存（5秒）', 'successful recording restores the button label');
      }
      // データなしで停止: 空ファイルを落とさず、得られなかったと知らせる
      {
        downloads.length = 0;
        const Rec = makeRecorderClass({ giveData: false });
        const { registry } = boot({}, { mediaRecorder: Rec });
        registry.get('btn-rec').listeners.click[0]();
        Rec.instances[0].stop();
        ok(downloads.length === 0, 'recording with no data downloads no empty file');
        ok(registry.get('err').textContent.includes('録画データが得られませんでした'), 'recording with no data is explained');
        ok(registry.get('btn-rec').textContent === '動画を保存（5秒）', 'recording with no data restores the button label');
      }
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  }

  // PWA: https 配信時の起動では Service Worker が登録され、file:// では登録されない
  {
    const registered = [];
    const nav = { serviceWorker: { register: url => { registered.push(url); return Promise.resolve(); } } };
    const { registry } = boot({}, { navigator: nav, protocol: 'https:' });
    ok(registered.length === 1 && registered[0] === 'sw.js', 'https boot registers sw.js once');
    ok(registry.get('err').textContent === '', 'https boot shows no error');
  }
  {
    const registered = [];
    const nav = { serviceWorker: { register: url => { registered.push(url); return Promise.resolve(); } } };
    boot({}, { navigator: nav, protocol: 'file:' });
    ok(registered.length === 0, 'file boot does not register a service worker');
  }
}

// shader backgrounds (AQUA 由来の純粋ロジック)
{
  ok(Array.isArray(L.SHADER_PRESETS) && L.SHADER_PRESETS.length >= 4, 'shader presets exist');
  ok(L.SHADER_PALETTES.length === 6 && L.SHADER_PALETTES.every(c => c.length === 3), 'palettes are rgb triples');
  for (const p of L.SHADER_PRESETS) {
    ok(typeof p.id === 'string' && typeof p.code === 'string' && p.code.includes('void main()'), `preset ${p.id} has main`);
    const defs = L.parseShaderParams(p.code);
    ok(defs.length >= 1 && defs.length <= 8, `preset ${p.id} params in 1..8`);
    for (const d of defs) ok(d.min < d.max && d.def >= d.min && d.def <= d.max, `preset ${p.id} param ${d.name} sane`);
  }
  ok(L.parseShaderParams('void main(){}').length === 0, 'no annotations -> no params');
  const many = Array.from({ length: 12 }, (_, i) => `// @param p${i} [0, 1, 0.5]`).join('\n');
  ok(L.parseShaderParams(many).length === 8, 'params capped at 8');

  const w1 = L.wrapShaderSource('uniform float iTime;\nvoid main(){ gl_FragColor = vec4(1.); }', false);
  ok((w1.src.match(/uniform float iTime;/g) || []).length === 1, 'user redeclaration stripped, header supplies it once');
  ok(w1.src.includes('uniform float u_p[8];'), 'header supplies u_p');
  const w2 = L.wrapShaderSource('void mainImage(out vec4 c, in vec2 fc){ c = vec4(1.); }', false);
  ok(w2.src.includes('void main()') && w2.src.includes('mainImage(_c, gl_FragCoord.xy)'), 'mainImage wrapped');
  const w3 = L.wrapShaderSource('void main(){ gl_FragColor = vec4(1.); }', true);
  ok(w3.src.startsWith('#version 300 es'), 'GL2 header starts with version');
  ok(w3.src.includes('#define gl_FragColor _outColor'), 'GL2 maps gl_FragColor');
  ok(w3.headerLines > 10, 'header line count tracked');
}

// ---------- PWA: manifest ----------
{
  const manifest = JSON.parse(readFileSync(new URL('./manifest.webmanifest', import.meta.url), 'utf8'));
  ok(typeof manifest.name === 'string' && manifest.name.includes('Shiro') && manifest.short_name === 'Shiro', 'manifest names');
  ok(manifest.display === 'standalone', 'manifest display standalone');
  ok(manifest.start_url === './index.html' && manifest.scope === './', 'manifest start_url and scope are relative');
  ok(manifest.theme_color === '#14151a' && manifest.background_color === '#14151a', 'manifest colors match the app background');
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  ok(html.includes('<link rel="manifest" href="manifest.webmanifest">'), 'index.html links the manifest');
  ok(html.includes('<meta name="theme-color" content="#14151a">'), 'index.html theme-color matches the manifest');
  ok(html.includes('rel="apple-touch-icon"'), 'index.html has an apple-touch-icon');
  const byKey = new Map();
  for (const icon of manifest.icons) for (const s of icon.sizes.split(' ')) byKey.set(`${s}|${icon.purpose || 'any'}`, icon);
  ok(byKey.has('192x192|any') && byKey.has('512x512|any'), 'manifest declares 192 and 512 icons');
  ok(byKey.has('512x512|maskable'), 'manifest declares a maskable icon');
  for (const icon of manifest.icons) {
    const buf = readFileSync(new URL('./' + icon.src, import.meta.url));
    ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `icon ${icon.src} is a PNG`);
    ok(icon.sizes.split(' ').includes(`${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`), `icon ${icon.src} dimensions match the manifest`);
    ok(icon.type === 'image/png', `icon ${icon.src} type is image/png`);
  }
}

// ---------- PWA: 登録ポリシー（http(s) のみ・失敗は本体を妨げない） ----------
{
  const calls = [];
  const navOk = { serviceWorker: { register: u => { calls.push(u); return Promise.resolve(); } } };
  ok(L.registerServiceWorker(navOk, { protocol: 'https:' }) === true && calls[0] === 'sw.js', 'sw registered over https');
  ok(L.registerServiceWorker(navOk, { protocol: 'http:' }) === true, 'sw registered over http');
  ok(L.registerServiceWorker(navOk, { protocol: 'file:' }) === false && calls.length === 2, 'sw not registered on file:');
  ok(L.registerServiceWorker({}, { protocol: 'https:' }) === false, 'sw unsupported browser -> false');
  ok(L.registerServiceWorker(null, null) === false, 'sw missing env -> false');
  ok(L.registerServiceWorker({ serviceWorker: { register: () => { throw new Error('x'); } } }, { protocol: 'https:' }) === false, 'sw register throw is swallowed');
  ok(L.registerServiceWorker({ serviceWorker: { register: () => Promise.reject(new Error('x')) } }, { protocol: 'https:' }) === true, 'sw register rejection is swallowed');
}

// ---------- PWA: Service Worker の振る舞い（vm + フェイク CacheStorage） ----------
{
  const ORIGIN = 'https://example.test';
  const makeRes = body => ({ status: 200, body, clone() { return makeRes(body); } });
  class FakeCache {
    constructor() { this.map = new Map(); }
    async addAll(urls) { for (const u of urls) this.map.set(new URL(u, ORIGIN + '/').href, makeRes('shell:' + u)); }
    async put(req, res) { this.map.set(typeof req === 'string' ? new URL(req, ORIGIN + '/').href : req.url, res); }
    async match(req, opts = {}) {
      const key = typeof req === 'string' ? new URL(req, ORIGIN + '/').href : req.url;
      if (this.map.has(key)) return this.map.get(key);
      if (opts.ignoreSearch) {
        const bare = key.split('?')[0];
        for (const [k, v] of this.map) if (k.split('?')[0] === bare) return v;
      }
      return undefined;
    }
  }
  class FakeCacheStorage {
    constructor() { this.byName = new Map(); }
    async open(name) { if (!this.byName.has(name)) this.byName.set(name, new FakeCache()); return this.byName.get(name); }
    async keys() { return [...this.byName.keys()]; }
    async delete(name) { return this.byName.delete(name); }
  }
  const loadSW = (storage, fetchImpl, versionOverride) => {
    let code = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
    if (versionOverride) code = code.replace(/const SW_VERSION = '[^']+'/, `const SW_VERSION = '${versionOverride}'`);
    const listeners = {};
    const calls = { skipWaiting: 0, claim: 0 };
    const sb = {
      console, URL, module: { exports: {} },
      self: {
        addEventListener: (type, fn) => { listeners[type] = fn; },
        location: { origin: ORIGIN },
        skipWaiting: () => { calls.skipWaiting++; return Promise.resolve(); },
        clients: { claim: () => { calls.claim++; return Promise.resolve(); } },
      },
      caches: storage, fetch: fetchImpl,
    };
    vm.createContext(sb);
    vm.runInContext(code, sb);
    return { listeners, calls, api: sb.module.exports };
  };
  const fireLifecycle = async (sw, type) => {
    let p;
    sw.listeners[type]({ waitUntil: q => { p = q; } });
    await p;
  };
  const fireFetch = async (sw, request) => {
    let p, responded = false;
    sw.listeners.fetch({ request, respondWith: q => { responded = true; p = q; } });
    return responded ? p : undefined;
  };
  const online = async req => makeRes('net:' + req.url);
  const offline = async () => { throw new Error('offline'); };

  const storage = new FakeCacheStorage();
  await storage.open('shiro-shell-0.0.0+0'); // 前版の残骸
  const sw = loadSW(storage, online);
  ok(sw.api.APP_SHELL.includes('./index.html') && sw.api.APP_SHELL.includes('./app.js')
    && sw.api.APP_SHELL.includes('./manifest.webmanifest'), 'app shell covers page, script and manifest');
  ok(sw.api.APP_SHELL.filter(u => u.includes('icon')).length === 3, 'app shell covers the icons');
  ok(sw.api.CACHE_NAME === 'shiro-shell-' + sw.api.SW_VERSION, 'cache name carries the version');

  await fireLifecycle(sw, 'install');
  const shellCache = await storage.open(sw.api.CACHE_NAME);
  ok(shellCache.map.size === sw.api.APP_SHELL.length, 'install precaches the whole shell');
  ok(sw.calls.skipWaiting === 1, 'install skips waiting');

  await fireLifecycle(sw, 'activate');
  ok(!(await storage.keys()).includes('shiro-shell-0.0.0+0'), 'activate deletes the old-version cache');
  ok((await storage.keys()).includes(sw.api.CACHE_NAME), 'activate keeps the current cache');
  ok(sw.calls.claim === 1, 'activate claims clients');

  // 在線時: ネットワーク優先で返し、キャッシュも新しい内容に差し替わる（固着しない）
  const res1 = await fireFetch(sw, { method: 'GET', url: ORIGIN + '/app.js', mode: 'cors' });
  ok(res1 && res1.body === 'net:' + ORIGIN + '/app.js', 'online fetch returns the network response');
  const cached = await shellCache.match({ url: ORIGIN + '/app.js' });
  ok(cached && cached.body === 'net:' + ORIGIN + '/app.js', 'online fetch refreshes the cache');

  // オフライン時: 直近のキャッシュで起動できる
  const swOff = loadSW(storage, offline);
  const res2 = await fireFetch(swOff, { method: 'GET', url: ORIGIN + '/app.js', mode: 'cors' });
  ok(res2 && res2.body === 'net:' + ORIGIN + '/app.js', 'offline fetch falls back to the cache');
  const res3 = await fireFetch(swOff, { method: 'GET', url: ORIGIN + '/opened/from/a/share/link', mode: 'navigate' });
  ok(res3 && res3.body === 'shell:./index.html', 'offline navigation falls back to index.html');

  // 扱わないリクエストは素通し（respondWith しない）
  ok(await fireFetch(sw, { method: 'GET', url: 'https://other.example/x.js', mode: 'cors' }) === undefined, 'cross-origin fetch is left alone');
  ok(await fireFetch(sw, { method: 'POST', url: ORIGIN + '/app.js', mode: 'cors' }) === undefined, 'non-GET fetch is left alone');

  // 版上げ: 新しい SW が有効化されると旧キャッシュは消える
  const sw2 = loadSW(storage, online, '0.1.0+2');
  await fireLifecycle(sw2, 'install');
  await fireLifecycle(sw2, 'activate');
  const names = await storage.keys();
  ok(!names.includes(sw.api.CACHE_NAME) && names.includes(sw2.api.CACHE_NAME), 'version bump purges the previous shell cache');
}

console.log(`${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
