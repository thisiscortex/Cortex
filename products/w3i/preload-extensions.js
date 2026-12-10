'use strict';

module.exports = Object.freeze([{
  id: 'w3i-native-apps',
  productId: 'w3i',
  createBridge({ ipcRenderer }) {
    return {
      w3iHedgeFund: {
        status: () => ipcRenderer.invoke('w3i-hedge-fund-status'),
        install: () => ipcRenderer.invoke('w3i-hedge-fund-install'),
        open: () => ipcRenderer.invoke('w3i-hedge-fund-open'),
        uninstall: () => ipcRenderer.invoke('w3i-hedge-fund-uninstall'),
      },
      sweetWalletDashboard: {
        status: () => ipcRenderer.invoke('sweet-wallet-dashboard-status'),
        open: () => ipcRenderer.invoke('sweet-wallet-dashboard-open'),
        reset: () => ipcRenderer.invoke('sweet-wallet-dashboard-reset'),
      },
      sweetOnboarding: {
        status: () => ipcRenderer.invoke('sweet-onboarding-status'),
        mark: (choice) => ipcRenderer.invoke('sweet-onboarding-mark', choice),
      },
      analytics: {
        launch: () => ipcRenderer.invoke('w3i-analytics-launch'),
        onEvent: (callback) => {
          const listener = (_event, payload) => callback(payload);
          ipcRenderer.on('w3i-analytics-event', listener);
          return () => ipcRenderer.removeListener('w3i-analytics-event', listener);
        },
      },
      dopamineMobileLink: {
        beginCamera: () => ipcRenderer.invoke('dopamine-link-camera-begin'),
        endCamera: () => ipcRenderer.invoke('dopamine-link-camera-end'),
      },
      reportWeb: {
        status: () => ipcRenderer.invoke('report-web-status'),
        install: () => ipcRenderer.invoke('report-web-install'),
        open: () => ipcRenderer.invoke('report-web-open'),
        uninstall: () => ipcRenderer.invoke('report-web-uninstall'),
      },
    };
  },
}]);
