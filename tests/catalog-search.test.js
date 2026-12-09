import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
  normalizeCatalogTitle,
  partitionCatalogResults,
} from '../src/shared/catalog-search.ts';

describe('catalog-search shared helpers', () => {
  it('normalizes titles uniformly across diacritics and punctuation', () => {
    assert.equal(normalizeCatalogTitle('Alan Wake II'), 'alanwakeii');
    assert.equal(normalizeCatalogTitle('Liên Minh Huyền Thoại'), 'lienminhhuyenthoai');
    assert.equal(normalizeCatalogTitle('Đấu Trường Chân Lý!'), 'dautruongchanly');
  });

  it('distinguishes Steam and Non-Steam items and avoids appId=0 key collisions', () => {
    const steamItem = { appId: 108710, name: 'Alan Wake', headerUrl: 'https://steam/108710.jpg', source: 'steam' };
    const epicItemA = { appId: 0, igdbId: 1111, name: 'Alan Wake 2', headerUrl: '', source: 'igdb' };
    const epicItemB = { appId: 0, igdbId: 2222, name: 'Fortnite', headerUrl: '', source: 'igdb' };

    assert.equal(isNonSteamSearchResult(steamItem), false);
    assert.equal(isNonSteamSearchResult(epicItemA), true);
    assert.equal(isNonSteamSearchResult({ appId: 0, name: 'Minecraft' }), true);

    assert.equal(getSearchResultKey(steamItem), 'steam:108710');
    assert.equal(getSearchResultKey(epicItemA), 'igdb:1111');
    assert.notEqual(getSearchResultKey(epicItemA), getSearchResultKey(epicItemB));
  });

  it('partitions results with Steam first and Non-Steam second preserving order', () => {
    const items = [
      { appId: 108710, name: 'Alan Wake', source: 'steam' },
      { appId: 0, igdbId: 1111, name: 'Alan Wake 2', source: 'igdb' },
      { appId: 202750, name: "Alan Wake's American Nightmare", source: 'steam' },
      { appId: 0, igdbId: 2222, name: 'Fortnite', source: 'igdb' },
    ];
    const { steam, nonSteam } = partitionCatalogResults(items);
    assert.deepEqual(steam.map((i) => i.name), ['Alan Wake', "Alan Wake's American Nightmare"]);
    assert.deepEqual(nonSteam.map((i) => i.name), ['Alan Wake 2', 'Fortnite']);
  });

  it('formats Non-Steam platform and release year metadata cleanly', () => {
    assert.equal(
      formatNonSteamMeta({ platformLabel: 'Epic Games • PC', releaseYear: 2023 }),
      'Epic Games • PC • 2023'
    );
    assert.equal(
      formatNonSteamMeta({ platformLabel: null, releaseYear: null }),
      'IGDB'
    );
  });
});
