// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_COMPRESS_THRESHOLD_BYTES,
  extractClipboardImages,
  prepareImageForUpload,
} from '../src/client/image-upload.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('client image upload helpers', () => {
  it('extracts clipboard images from files or falls back to items', () => {
    const imgFile = new File(['abc'], 'paste.png', { type: 'image/png' });
    const textFile = new File(['txt'], 'note.txt', { type: 'text/plain' });

    expect(extractClipboardImages(null)).toEqual([]);
    expect(
      extractClipboardImages({
        files: [textFile, imgFile] as unknown as FileList,
        items: [] as unknown as DataTransferItemList,
      } as DataTransfer),
    ).toEqual([imgFile]);

    expect(
      extractClipboardImages({
        files: [] as unknown as FileList,
        items: [
          { kind: 'string', type: 'text/plain', getAsFile: () => null },
          { kind: 'file', type: 'image/jpeg', getAsFile: () => imgFile },
        ] as unknown as DataTransferItemList,
      } as DataTransfer),
    ).toEqual([imgFile]);
  });

  it('keeps small files and GIFs untouched and falls back when canvas is unavailable', async () => {
    const small = new File([new Uint8Array(CLIENT_COMPRESS_THRESHOLD_BYTES)], 'small.jpg', { type: 'image/jpeg' });
    expect(await prepareImageForUpload(small)).toBe(small);

    const gif = new File([new Uint8Array(2 * 1024 * 1024)], 'anim.gif', { type: 'image/gif' });
    expect(await prepareImageForUpload(gif)).toBe(gif);

    const largeJpg = new File([new Uint8Array(2 * 1024 * 1024)], 'photo.jpg', { type: 'image/jpeg' });
    expect(await prepareImageForUpload(largeJpg)).toBe(largeJpg);
  });

  it('compresses an oversized opaque PNG into a smaller JPEG file', async () => {
    const oversizedPng = new File([new Uint8Array(9 * 1024 * 1024)], 'clipboard.png', { type: 'image/png' });

    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-image');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 2000;
        naturalHeight = 1511;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillStyle: '',
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: () => ({ data: new Uint8ClampedArray([200, 120, 90, 255]) }),
        }) as unknown as CanvasRenderingContext2D,
    );

    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      callback(new Blob([new Uint8Array(320_000)], { type: type ?? 'image/jpeg' }));
    });

    const result = await prepareImageForUpload(oversizedPng);
    expect(createUrl).toHaveBeenCalledWith(oversizedPng);
    expect(revokeUrl).toHaveBeenCalledWith('blob:mock-image');
    expect(result).not.toBe(oversizedPng);
    expect(result.type).toBe('image/jpeg');
    expect(result.name).toBe('clipboard.jpg');
    expect(result.size).toBe(320_000);
  });
});
