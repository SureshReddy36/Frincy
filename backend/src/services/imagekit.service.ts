export interface ImageKitUploadResult {
  fileId: string;
  url: string;
  name: string;
}

export class ImageKitService {
  private get privateKey(): string {
    return process.env.IMAGEKIT_PRIVATE_KEY || '';
  }

  private get urlEndpoint(): string {
    return process.env.IMAGEKIT_URL_ENDPOINT || '';
  }

  isConfigured(): boolean {
    return Boolean(this.privateKey && this.urlEndpoint);
  }

  private authHeader(): string {
    return `Basic ${Buffer.from(`${this.privateKey}:`).toString('base64')}`;
  }

  async uploadBase64Image(
    base64Data: string,
    fileName: string,
    folder: string = '/frincy/avatars'
  ): Promise<ImageKitUploadResult> {
    if (!this.isConfigured()) {
      throw Object.assign(
        new Error(
          'ImageKit is not configured on the server. Please add IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, and IMAGEKIT_URL_ENDPOINT to backend/.env.'
        ),
        { statusCode: 503 }
      );
    }

    const cleanBase64 = base64Data.startsWith('data:')
      ? base64Data
      : `data:image/jpeg;base64,${base64Data}`;

    const form = new FormData();
    form.append('file', cleanBase64);
    form.append('fileName', fileName);
    form.append('folder', folder);
    form.append('useUniqueFileName', 'true');

    const response = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
      method: 'POST',
      headers: {
        Authorization: this.authHeader(),
      },
      body: form as any,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`ImageKit upload failed (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as { fileId: string; url: string; name: string };
    // Append cache-busting timestamp so clients always fetch the latest image
    const separator = data.url.includes('?') ? '&' : '?';
    return {
      fileId: data.fileId,
      url: `${data.url}${separator}v=${Date.now()}`,
      name: data.name,
    };
  }

  async deleteFileByUrlOrId(fileId?: string | null): Promise<void> {
    if (!fileId || !this.isConfigured()) return;
    try {
      await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: this.authHeader(),
        },
      });
    } catch {
      // Non-fatal cleanup error
    }
  }
}

export const imageKitService = new ImageKitService();

