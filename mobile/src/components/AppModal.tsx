// Use this instead of React Native's Modal: a Modal is drawn above every
// screen, also above the app lock, so open ones are hidden while locked.
import React from 'react'
import { Modal as NativeModal, Pressable, View, type ModalProps } from 'react-native'
import { useLocked } from '@/lib/lock'
import { useLayout } from '@/lib/layout'

/** The dimmed screen behind a sheet; on a tablet the sheet is a column in the middle. */
const DIM = 'rgba(2,26,29,0.45)'

export function Modal({ visible = true, children, ...rest }: ModalProps) {
  const locked = useLocked()
  const { tablet } = useLayout()
  return (
    <NativeModal {...rest} supportedOrientations={['portrait', 'landscape']} visible={visible && !locked}>
      {rest.transparent ? (
        <View style={{ flex: 1, alignItems: 'center', backgroundColor: DIM }}>
          {tablet ? <Pressable accessible={false} importantForAccessibility="no" onPress={rest.onRequestClose as (() => void) | undefined} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} /> : null}
          <View style={{ flex: 1, width: '100%', maxWidth: tablet ? 620 : undefined }}>{children}</View>
        </View>
      ) : children}
    </NativeModal>
  )
}
