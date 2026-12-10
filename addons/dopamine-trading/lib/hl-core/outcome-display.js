function parseOutcomeDescription(description) {
  return String(description || '')
    .split('|')
    .reduce((acc, part) => {
      const index = part.indexOf(':');
      if (index <= 0) return acc;
      acc[part.slice(0, index).trim()] = part.slice(index + 1).trim();
      return acc;
    }, {});
}

function formatPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value || '');
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function getBucketLabel(marketDescription, answerDescription, fallbackIndex) {
  const fields = parseOutcomeDescription(marketDescription);
  const answerFields = parseOutcomeDescription(answerDescription);
  const thresholds = String(fields.priceThresholds || '')
    .split(',')
    .map(Number)
    .filter(Number.isFinite);
  const parsedIndex = Number(answerFields.index);
  const index = Number.isInteger(parsedIndex) ? parsedIndex : fallbackIndex;

  if (fields.class !== 'priceBucket' || !thresholds.length) return undefined;
  if (index === 0) return `Below ${formatPrice(thresholds[0])}`;

  const lower = thresholds[index - 1];
  const upper = thresholds[index];
  if (upper == null) return `Above ${formatPrice(lower)}`;
  return `${formatPrice(lower)} to ${formatPrice(upper)}`;
}

function getMarketDisplayName(market = {}) {
  const fields = parseOutcomeDescription(market.description);

  if (fields.class === 'priceBinary' && fields.underlying && fields.targetPrice) {
    return `${fields.underlying} >= ${formatPrice(fields.targetPrice)}`;
  }

  if (fields.class === 'priceBucket' && fields.underlying) {
    return `${fields.underlying} price range`;
  }

  return market.name || 'Outcome market';
}

function decorateOutcomeMeta(outcomeMeta = {}) {
  const outcomes = (outcomeMeta.outcomes || []).map((o) => ({
    ...o,
    _displayName: getMarketDisplayName(o),
  }));
  const byOutcome = new Map(outcomes.map((o) => [Number(o.outcome), o]));
  const questions = (outcomeMeta.questions || []).map((q) => ({
    ...q,
    _displayName: getMarketDisplayName(q),
  }));

  for (const question of questions) {
    const marketLabel = question._displayName || question.name;
    if (question.fallbackOutcome != null) {
      const fallback = byOutcome.get(Number(question.fallbackOutcome));
      if (fallback && !fallback._marketDisplayName) {
        fallback._marketDisplayName = marketLabel;
        fallback._answerDisplayName = fallback._displayName || fallback.name;
      }
    }

    (question.namedOutcomes || []).forEach((outcomeId, answerIndex) => {
      const outcome = byOutcome.get(Number(outcomeId));
      if (!outcome) return;
      outcome._marketDisplayName = marketLabel;
      outcome._answerDisplayName = getBucketLabel(question.description, outcome.description, answerIndex)
        || outcome._displayName
        || outcome.name;
      outcome._answerIndex = answerIndex;
      outcome._question = question.question;
    });
  }

  outcomes.forEach((outcome) => {
    if (!outcome._marketDisplayName) outcome._marketDisplayName = outcome._displayName || outcome.name;
  });

  return { ...outcomeMeta, outcomes, questions };
}

function getOutcomeMarketLabel(outcome = {}) {
  return outcome._marketDisplayName || outcome._displayName || getMarketDisplayName(outcome);
}

function getOutcomeAnswerLabel(outcome = {}) {
  return outcome._answerDisplayName || outcome._displayName || getMarketDisplayName(outcome);
}

function getOutcomeTitleLabel(outcome = {}) {
  const market = getOutcomeMarketLabel(outcome);
  const answer = getOutcomeAnswerLabel(outcome);
  return answer && answer !== market ? `${market} / ${answer}` : market;
}

function getOutcomeAssetDisplayName(outcome = {}, sideName = '') {
  const title = getOutcomeTitleLabel(outcome);
  const side = sideName || 'Side';
  return `${title} / ${side}`;
}

module.exports = {
  parseOutcomeDescription,
  formatPrice,
  getBucketLabel,
  getMarketDisplayName,
  decorateOutcomeMeta,
  getOutcomeMarketLabel,
  getOutcomeAnswerLabel,
  getOutcomeTitleLabel,
  getOutcomeAssetDisplayName,
};
