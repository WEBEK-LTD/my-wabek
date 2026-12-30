// Choosing a file on the phone and sending it to the server (chat, templates).
import { Platform } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import * as DocumentPicker from 'expo-document-picker'
import { api } from '@/lib/api'

export type PickedFile = { uri: string; name: string; mime: string; size?: number }

/**
 * A photo or video of the phone as JPEG / PNG or MP4: WhatsApp takes neither HEIC nor MOV, the iPhone's own formats.
 * The phone's own picker hands over only what was chosen, so no permission is asked for.
 */
export async function pickMedia(mediaTypes: ImagePicker.MediaType[]): Promise<PickedFile | null> {
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes,
    quality: 0.85,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  })
  const a = r.assets?.[0]
  return a ? { uri: a.uri, name: a.fileName || `photo-${Date.now()}.jpg`, mime: a.mimeType || (a.type === 'video' ? 'video/mp4' : 'image/jpeg'), size: a.fileSize } : null
}

export async function pickDocument(type = '*/*'): Promise<PickedFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false })
  const a = r.assets?.[0]
  return a ? { uri: a.uri, name: a.name, mime: a.mimeType || 'application/octet-stream', size: a.size } : null
}

export async function uploadFile(file: PickedFile) {
  const form = new FormData()
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob()
    form.append('file', blob, file.name)
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob)
  }
  return api<{ url: string; mimeType: string; filename: string }>('/api/whatsapp/chat-upload', { method: 'POST', form })
}

/** File types and size Meta takes in the header of a template. */
export const TPL_FILES = {
  image: { types: ['image/jpeg', 'image/png'], mb: 5 },
  video: { types: ['video/mp4', 'video/3gpp'], mb: 16 },
  document: { types: ['application/pdf'], mb: 16 },
}
