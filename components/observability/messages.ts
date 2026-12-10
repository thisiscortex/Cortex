export const reportingMessages = {
  en: {
    title: 'Error reporting', description: 'Help diagnose crashes and unexpected failures in Cortex.',
    toggle: 'Send error reports', on: 'On', off: 'Off', saving: 'Saving…', loading: 'Loading reporting settings…',
    desktopOnly: 'Error reporting is available in the Cortex desktop app.',
    notConfigured: 'Reporting is not configured for this build. No reports are sent.',
    active: 'Filtered error reports are sent to Sentry.',
    disabled: 'Reporting is off. Pending reports are deleted and retries are stopped.',
    privacy: 'Reports include app version, error type and code locations. Conversation text, credentials, file paths outside Cortex, screenshots and memory dumps are excluded. Crashes and failed starts of installed App Store apps are reported the same way, with only the app name and version.',
    error: 'Could not update error reporting. Try again.',
  },
  fr: {
    title: 'Rapports d’erreurs', description: 'Aidez à diagnostiquer les plantages et les erreurs inattendues de Cortex.',
    toggle: 'Envoyer les rapports d’erreurs', on: 'Activé', off: 'Désactivé', saving: 'Enregistrement…', loading: 'Chargement des paramètres…',
    desktopOnly: 'Les rapports d’erreurs sont disponibles dans l’application de bureau Cortex.',
    notConfigured: 'Les rapports ne sont pas configurés pour cette version. Aucun rapport n’est envoyé.',
    active: 'Les rapports d’erreurs filtrés sont envoyés à Sentry.',
    disabled: 'Rapports désactivés. Les rapports en attente sont supprimés et les tentatives arrêtées.',
    privacy: 'Les rapports incluent la version de l’application, le type d’erreur et les emplacements du code. Les conversations, identifiants, chemins hors Cortex, captures d’écran et dumps mémoire sont exclus. Les plantages et échecs de démarrage des apps installées depuis l’App Store sont signalés de la même façon, avec seulement le nom et la version de l’app.',
    error: 'Impossible de modifier les rapports d’erreurs. Réessayez.',
  },
} as const;
