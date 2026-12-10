'use strict';

const { createProductAnalyticsController } = require('../../electron/product-analytics-main');

module.exports = Object.freeze([{
  id: 'cortex-analytics',
  productId: 'cortex',
  create(context) {
    const analytics = createProductAnalyticsController(context);
    return {
      start: () => analytics.start(),
      dispose: () => analytics.dispose(),
    };
  },
}]);
