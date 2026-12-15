import { ShareComposer } from '@/components/share-overlay/composer';
import { stickerLayouts } from '@/components/story-sticker/story-sticker';
import { useStickerModel, type StickerSession } from '@/lib/story-sticker/data';

type Props = {
  visible: boolean;
  session: StickerSession | null;
  onClose: () => void;
};

// The lock-in share (done screen + check-in detail). SHARE-1: the FIX-K card sheet is replaced by
// the overlay composer — pick a photo / video or Sticker only, place the transparent sticker, pick
// an ink and a layout, Location off by default, then Instagram / Snapchat / Save / More.
export function StoryShareSheet({ visible, session, onClose }: Props) {
  const { model } = useStickerModel(visible ? session : null);
  return (
    <ShareComposer
      visible={visible && model != null}
      onClose={onClose}
      title="Share your lock-in"
      dialogTitle="Share your lock-in"
      layouts={model ? stickerLayouts(model) : []}
      place={model?.place ?? null}
      analytics={{ goal_type: session?.goalType ?? null }}
    />
  );
}
