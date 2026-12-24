import { SafeAreaView } from 'react-native-safe-area-context';

import { ForestsBrowse } from '@/components/forests/forests-browse';
import { SpaceHeader } from '@/components/ui/space-kit';

// CIRCLES (forests in the DB) — browse and find your people. It was the second half of Home's Feed · Forests
// toggle; Home is the immersive feed now (mock 317), so its chip row opens Forests here instead.
// /agora still carries the toggle for anyone who arrives that way.

export default function ForestsScreen() {
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }}>
      <SpaceHeader title="Circles" subtitle="your people: clubs, classes and crews" />
      <ForestsBrowse />
    </SafeAreaView>
  );
}
