import React from 'react';
import { StyleSheet } from 'react-native';
import { Button, type ButtonProps } from 'react-native-paper';

/**
 * Primary action button with a consistent blue background and black text.
 */
export function PrimaryButton({
  style,
  contentStyle,
  labelStyle,
  mode = 'contained',
  buttonColor,
  textColor,
  ...rest
}: ButtonProps) {
  const isContained = mode === 'contained';
  return (
    <Button
      mode={mode}
      buttonColor={buttonColor ?? (isContained ? '#3B82F6' : undefined)}
      textColor={textColor ?? (isContained ? '#000000' : undefined)}
      style={[isContained && styles.button, style]}
      contentStyle={[isContained && styles.content, contentStyle]}
      labelStyle={[isContained && styles.label, labelStyle]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 10,
    elevation: 0,
    shadowOpacity: 0,
  },
  content: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  label: {
    fontWeight: '600',
    letterSpacing: 0.2,
  },
});

