<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Modules\Media\Services\StorageService;
use PHPUnit\Framework\TestCase;
use RuntimeException;

final class StorageSniffTest extends TestCase
{
    private string $tmpDir;
    private StorageService $storage;

    protected function setUp(): void
    {
        $this->tmpDir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'aniver_sniff_'.bin2hex(random_bytes(4));
        mkdir($this->tmpDir, 0770, true);
        $this->storage = new StorageService();
    }

    protected function tearDown(): void
    {
        foreach (glob($this->tmpDir.DIRECTORY_SEPARATOR.'*') ?: [] as $f) {
            @unlink($f);
        }
        @rmdir($this->tmpDir);
    }

    public function testSniffsValidJpegAndRejectsSvgAndHeic(): void
    {
        $jpg = $this->tmpDir.DIRECTORY_SEPARATOR.'ok.jpg';
        file_put_contents($jpg, "\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xFF\xD9");
        $res = $this->storage->sniffAndValidate($jpg);
        self::assertSame('image', $res['kind']);
        self::assertSame('image/jpeg', $res['mime']);
        self::assertSame('jpg', $res['ext']);

        $svg = $this->tmpDir.DIRECTORY_SEPARATOR.'bad.svg';
        file_put_contents($svg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        try {
            $this->storage->sniffAndValidate($svg);
            self::fail('SVG must be rejected');
        } catch (RuntimeException $e) {
            self::assertStringContainsString('unsupported', $e->getMessage());
        }

        $heic = $this->tmpDir.DIRECTORY_SEPARATOR.'bad.heic';
        file_put_contents($heic, "\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic");
        try {
            $this->storage->sniffAndValidate($heic);
            self::fail('HEIC must be rejected');
        } catch (RuntimeException $e) {
            self::assertSame('unsupported_heif_brand', $e->getMessage());
        }
    }

    public function testSniffsMp4AndMov(): void
    {
        $mp4 = $this->tmpDir.DIRECTORY_SEPARATOR.'clip.mp4';
        file_put_contents($mp4, "\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isommp41");
        $res = $this->storage->sniffAndValidate($mp4);
        self::assertSame('video', $res['kind']);
        self::assertSame('video/mp4', $res['mime']);

        $mov = $this->tmpDir.DIRECTORY_SEPARATOR.'clip.mov';
        file_put_contents($mov, "\x00\x00\x00\x14ftypqt  \x20\x05\x03\x00qt  ");
        $resMov = $this->storage->sniffAndValidate($mov);
        self::assertSame('video', $resMov['kind']);
        self::assertSame('video/quicktime', $resMov['mime']);
    }
}
