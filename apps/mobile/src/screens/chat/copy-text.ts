import { Clipboard } from 'react-native';

/** React Native's own clipboard: a native package would keep the update off phones already installed. */
export const copyText = (text: string): void => Clipboard.setString(text);
