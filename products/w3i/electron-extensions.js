'use strict';

const { createW3iHedgeFundController } = require('../../electron/w3i-hedge-fund-main');
const { createW3iAuctionController } = require('../../electron/w3i-auction-main');
const { createW3iOneTapSellController } = require('../../electron/w3i-one-tap-sell-main');
const { createSweetWalletDashboardController } = require('../../electron/sweet-wallet-dashboard-main');
const { createSweetOnboardingController } = require('../../electron/sweet-onboarding-main');
const { createReportWebController } = require('../../electron/report-web-main');
const { createW3iAnalyticsController } = require('../../electron/w3i-analytics-main');
const { createDopamineMobileLinkController } = require('../../electron/dopamine-mobile-link-main');

module.exports = Object.freeze([{
  id: 'w3i-native-apps',
  productId: 'w3i',
  create(context) {
    const analytics = createW3iAnalyticsController(context);
    const controllers = [
      analytics,
      createW3iHedgeFundController(context),
      createSweetWalletDashboardController({ ...context, trackAnalytics: analytics.track }),
      createSweetOnboardingController(context),
      createReportWebController(context),
      createDopamineMobileLinkController(context),
    ];
    const auction = createW3iAuctionController(context);
    const oneTapSell = createW3iOneTapSellController(context);
    controllers.push(auction, oneTapSell);
    return {
      surfaceOpeners: {
        'w3i-auction': (input) => auction.openSurface(input),
        'w3i-one-tap-sell': (input) => oneTapSell.openSurface(input),
      },
      async start() {
        for (const controller of controllers) await controller.start?.();
      },
      dispose() {
        for (const controller of [...controllers].reverse()) controller.dispose();
      },
    };
  },
}]);
