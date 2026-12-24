// Use this instead of React Native's Modal: a Modal is drawn above every
// screen, also above the app lock, so open ones are hidden while locked.
import React from 'react'
import { Modal as NativeModal, type ModalProps } from 'react-native'
import { useLocked } from '@/lib/lock'

export function Modal({ visible = true, ...rest }: ModalProps) {
  const locked = useLocked()
  return <NativeModal {...rest} visible={visible && !locked} />
}
