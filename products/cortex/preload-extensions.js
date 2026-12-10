'use strict';

module.exports = Object.freeze([{
  id: 'cortex-analytics',
  productId: 'cortex',
  createBridge({ ipcRenderer }) {
    return {
      analytics: {
        launch: () => ipcRenderer.invoke('product-analytics-launch'),
      },
    };
  },
}]);
