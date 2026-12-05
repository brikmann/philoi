import * as AppleAuthentication from 'expo-apple-authentication';
import type { StyleProp, ViewStyle } from 'react-native';

export type AppleSignInButtonProps = {
  /** 'sign-in' for the welcome-back screen, 'continue' everywhere else. */
  kind: 'sign-in' | 'continue';
  cornerRadius: number;
  style?: StyleProp<ViewStyle>;
  onPress: () => void;
};

// Native: Apple's own button component, as the HIG requires (Guideline 4.8). The web build swaps in
// apple-sign-in-button.web.tsx, because this component renders nothing in a browser.
export function AppleSignInButton({ kind, cornerRadius, style, onPress }: AppleSignInButtonProps) {
  return (
    <AppleAuthentication.AppleAuthenticationButton
      buttonType={
        kind === 'sign-in'
          ? AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN
          : AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
      }
      buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
      cornerRadius={cornerRadius}
      style={style}
      onPress={onPress}
    />
  );
}
