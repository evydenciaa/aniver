<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Modules\Media\Services\ProjectionBuilder;
use PHPUnit\Framework\TestCase;

final class ProjectionBuilderTest extends TestCase
{
    public function testPublicProjectionNeverExposesOriginalsOrPrivateFields(): void
    {
        $builder = new ProjectionBuilder();
        $row = (object) [
            'id' => 10,
            'public_id' => '01jf8xabc1234567890abcdef',
            'media_type' => 'image',
            'mime' => 'image/jpeg',
            'width' => 4000,
            'height' => 6000,
            'duration_ms' => null,
            'published_sequence' => 7,
            'public_version' => 2,
            'active_generation' => 1,
            'first_published_at' => '2026-12-20T22:00:00Z',
            'processing_status' => 'ready',
            'safety_status' => 'approved',
            'hidden' => false,
            'featured' => true,
            'feature_sequence' => 3,
            'editorial_revision' => 1,
            'storage_key' => 'originals/1/secret.jpg',
        ];

        $variants = collect([
            (object) ['variant_key' => 'thumb_320', 'width' => 213, 'height' => 320, 'bytes' => 24000, 'mime' => 'image/jpeg', 'checksum_sha256' => str_repeat('a', 64)],
            (object) ['variant_key' => 'thumb_640', 'width' => 427, 'height' => 640, 'bytes' => 75000, 'mime' => 'image/jpeg', 'checksum_sha256' => str_repeat('b', 64)],
            (object) ['variant_key' => 'feed_960', 'width' => 640, 'height' => 960, 'bytes' => 165000, 'mime' => 'image/jpeg', 'checksum_sha256' => str_repeat('c', 64)],
            (object) ['variant_key' => 'gallery_1600', 'width' => 1067, 'height' => 1600, 'bytes' => 410000, 'mime' => 'image/jpeg', 'checksum_sha256' => str_repeat('d', 64)],
            (object) ['variant_key' => 'wall_1920', 'width' => 720, 'height' => 1080, 'bytes' => 438000, 'mime' => 'image/jpeg', 'checksum_sha256' => '1234567890abcdef'.str_repeat('0', 48)],
        ]);

        $proj = $builder->assemble($row, $variants);
        $json = json_encode($proj);

        // File URLs and assetVersion are decoupled from editorial public_version (no ?v=2 cache busting)
        self::assertSame('/media/01jf8xabc1234567890abcdef/gallery_1600/1', $proj['src']);
        self::assertSame('/media/01jf8xabc1234567890abcdef/wall_1920/1', $proj['wallSrc']);
        self::assertSame('g1-12345678', $proj['assetVersion']);
        self::assertSame(2, $proj['version']);
        self::assertSame(1067, $proj['variants']['gallery']['width']);
        self::assertSame(640, $proj['variants']['feed960']['width']);
        self::assertSame(3, $proj['featureSeq']);
        self::assertTrue($proj['featured']);
        self::assertStringNotContainsString('originals/', (string) $json);
        self::assertStringNotContainsString('secret.jpg', (string) $json);

        // Phase 2.5: editorial feature/unfeature bumps public_version without changing assetVersion or URLs
        $rowAfterFeature = clone $row;
        $rowAfterFeature->public_version = 7;
        $rowAfterFeature->featured = false;
        $rowAfterFeature->feature_sequence = null;
        $proj2 = $builder->assemble($rowAfterFeature, $variants);
        self::assertSame(7, $proj2['version']);
        self::assertSame($proj['assetVersion'], $proj2['assetVersion']);
        self::assertSame($proj['src'], $proj2['src']);
        self::assertSame($proj['wallSrc'], $proj2['wallSrc']);

        // Reprocessing bumps active_generation -> assetVersion and URLs DO change
        $rowGen2 = clone $row;
        $rowGen2->active_generation = 2;
        $projGen2 = $builder->assemble($rowGen2, $variants);
        self::assertSame('/media/01jf8xabc1234567890abcdef/wall_1920/2', $projGen2['wallSrc']);
        self::assertSame('g2-12345678', $projGen2['assetVersion']);
    }
}
