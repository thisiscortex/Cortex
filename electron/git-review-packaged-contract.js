const fs = require('node:fs');
const path = require('node:path');

const GIT_REVIEW_PACKAGED_CONTRACT = 'cortex-git-review-provider-query-v1';
const TURN_CHANGE_CARD_PACKAGED_CONTRACT = 'cortex-turn-change-card-reconciled-v1';
const PER_TURN_CHANGES_PACKAGED_CONTRACT = 'cortex-per-turn-changes-durable-v1';

function rendererChunkFiles(nextRoot) {
  const root = path.join(nextRoot, 'static', 'chunks');
  const files = [];
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      throw new Error(`Packaged Git review contract: renderer chunks are missing at ${root}`);
    }
    for (const entry of entries) {
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(candidate);
      else if (entry.isFile() && entry.name.endsWith('.js')) files.push(candidate);
    }
  }
  return files;
}

function assertPackagedGitReviewContract(nextRoot) {
  const chunks = rendererChunkFiles(nextRoot);
  const contents = chunks.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));
  const availability = contents.filter(({ text }) => text.includes(GIT_REVIEW_PACKAGED_CONTRACT));
  if (availability.length !== 1) {
    throw new Error(
      `Packaged Git review contract: expected exactly one renderer chunk with ${GIT_REVIEW_PACKAGED_CONTRACT}, found ${availability.length}`,
    );
  }
  const renderer = availability[0].text;
  for (const required of ['changes-quick-btn', 'status=1']) {
    if (!renderer.includes(required)) {
      throw new Error(`Packaged Git review contract: renderer is missing ${required}`);
    }
  }
  const card = contents.filter(({ text }) => text.includes(TURN_CHANGE_CARD_PACKAGED_CONTRACT));
  if (card.length !== 1 || !card[0].text.includes('message-change-card')) {
    throw new Error(`Packaged Git review contract: expected one reconciled turn-card chunk, found ${card.length}`);
  }
  const durable = contents.filter(({ text }) => text.includes(PER_TURN_CHANGES_PACKAGED_CONTRACT));
  const historyHydration = contents.some(({ text }) => text.includes('historyFiles'));
  if (durable.length !== 1 || !historyHydration) {
    throw new Error(`Packaged Git review contract: expected one durable per-turn hydration chunk, found ${durable.length}`);
  }
  return Object.freeze({
    contract: GIT_REVIEW_PACKAGED_CONTRACT,
    turnCardContract: TURN_CHANGE_CARD_PACKAGED_CONTRACT,
    perTurnChangesContract: PER_TURN_CHANGES_PACKAGED_CONTRACT,
    rendererChunk: availability[0].file,
    turnCardChunk: card[0].file,
    perTurnChangesChunk: durable[0].file,
  });
}

module.exports = {
  GIT_REVIEW_PACKAGED_CONTRACT,
  TURN_CHANGE_CARD_PACKAGED_CONTRACT,
  PER_TURN_CHANGES_PACKAGED_CONTRACT,
  assertPackagedGitReviewContract,
};
