import { describe, expect, it } from 'vitest';
import { baseType, fileHeaders, isImageType } from '../shared/files';

describe('uploaded file types', () => {
  it('matches a type whatever its case or parameters', () => {
    expect(baseType(' Image/PNG; charset=binary')).toBe('image/png');
    expect(isImageType('IMAGE/JPEG')).toBe(true);
    expect(isImageType('image/svg+xml')).toBe(true);
    expect(isImageType('Image/SVG+XML')).toBe(true);
  });

  it('makes images only of what a browser can draw', () => {
    expect(isImageType('image/heic')).toBe(false);
    expect(isImageType('image/tiff')).toBe(false);
    expect(isImageType('')).toBe(false);
    expect(isImageType(undefined)).toBe(false);
    expect(isImageType('application/pdf')).toBe(false);
  });

  it('never serves a file as a page that could run as the app', () => {
    const html = fileHeaders('text/html', 'evil.html');
    expect(html['Content-Type']).toBe('application/octet-stream');
    expect(html['Content-Disposition']).toMatch(/^attachment;/);
    expect(html['X-Content-Type-Options']).toBe('nosniff');
    // a made-up or differently cased type is no way round it
    expect(fileHeaders('TEXT/HTML', 'x.html')['Content-Disposition']).toMatch(/^attachment;/);
    expect(fileHeaders('application/xhtml+xml', 'x.xhtml')['Content-Disposition']).toMatch(/^attachment;/);
    expect(fileHeaders(undefined, 'x')['Content-Type']).toBe('application/octet-stream');
  });

  it('shows images, PDFs and media in a tab, with scripts off', () => {
    const svg = fileHeaders('Image/SVG+XML', 'logo.svg');
    expect(svg['Content-Type']).toBe('image/svg+xml');
    expect(svg['Content-Disposition']).toMatch(/^inline;/);
    expect(svg['Content-Security-Policy']).toMatch(/sandbox/);
    expect(svg['Content-Security-Policy']).toMatch(/default-src 'none'/);
    expect(fileHeaders('video/mp4', 'a.mp4')['Content-Disposition']).toMatch(/^inline;/);
    const pdf = fileHeaders('application/pdf', 'a.pdf');
    expect(pdf['Content-Disposition']).toMatch(/^inline;/);
    expect(pdf['Content-Security-Policy']).not.toMatch(/sandbox/);
  });

  it('keeps the file name from breaking the header', () => {
    expect(fileHeaders('text/plain', 'a"b\r\nc.txt')['Content-Disposition']).toBe('inline; filename="a_b__c.txt"');
  });
});
