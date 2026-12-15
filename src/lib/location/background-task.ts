import { Platform } from 'react-native';

import { BACKGROUND_CHECKIN_TASK, taskManagerModule } from './background-checkin';
import { ingestBackgroundFixes, type BackgroundFix } from './engine';

// Defines the background auto check-in task. Imported by the app entry (index.js) BEFORE
// expo-router, at module scope: when the OS wakes a killed app to deliver fixes, nothing renders, so
// a task defined in a screen or layout would not exist yet and the fixes would be dropped.

const TM = Platform.OS === 'web' ? null : taskManagerModule();

if (TM && !TM.isTaskDefined(BACKGROUND_CHECKIN_TASK)) {
  TM.defineTask(BACKGROUND_CHECKIN_TASK, async ({ data, error }) => {
    if (error || !data) return;
    const locations = (data as { locations?: BackgroundFix[] }).locations;
    if (!Array.isArray(locations) || locations.length === 0) return;
    try {
      await ingestBackgroundFixes(locations);
    } catch {
      // the next batch (or the next foreground run) reconciles
    }
  });
}
