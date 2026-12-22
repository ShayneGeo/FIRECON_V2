// Public read-only configuration. Never put an S3 access key in this file.
window.FIRECON_CONFIG = Object.freeze({
  bucket: 'https://umn1.osn.mghpcc.org/firehose',
  dates: ['2026-10-29','2026-10-30'], // used only if public listing and catalog are unavailable
  refreshSeconds: 120,
  perimeterEndpoint: 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query',
  // Optional: your public GoatCounter site code (not a token). Set publicVisitorCount only after enabling it in GoatCounter.
  analyticsSite: '',
  publicVisitorCount: false
});
