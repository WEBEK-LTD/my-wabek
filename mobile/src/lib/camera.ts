import { useCallback } from 'react'
import { Linking } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { useI18n } from '@/i18n'
import { showOptions } from '@/components/OptionsSheet'

export type Photo = ImagePicker.ImagePickerAsset

/**
 * Take a photo. A phone asks for the camera only once: after a refusal the way back is
 * its settings, so they are offered next to choosing a photo (which needs no permission).
 */
export function useTakePhoto() {
  const { t } = useI18n()
  return useCallback(async (options: ImagePicker.ImagePickerOptions, done: (photo: Photo) => void) => {
    const pick = (r: ImagePicker.ImagePickerResult) => { if (!r.canceled && r.assets?.[0]) done(r.assets[0]) }
    if ((await ImagePicker.requestCameraPermissionsAsync()).granted) return pick(await ImagePicker.launchCameraAsync(options))
    showOptions(t('camera_denied'), [
      { label: t('open_settings'), run: () => void Linking.openSettings() },
      { label: t('photo_library'), run: () => void ImagePicker.launchImageLibraryAsync({ ...options, mediaTypes: ['images'] }).then(pick) },
    ], t('cancel'))
  }, [t])
}
