<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Modules\Processing\Services\VideoProcessor;
use PHPUnit\Framework\TestCase;

final class VideoProcessorProfileTest extends TestCase
{
    public function testScaleFilterSelectsPortraitBoxForVerticalVideosAndLandscapeBoxForHorizontal(): void
    {
        // Vertical 9:16 (1080x1920) -> 720x1280 box (NOT crushed to 406x720!)
        self::assertSame(
            "scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            VideoProcessor::buildScaleFilter(1080, 1920)
        );

        // Landscape 16:9 (1920x1080) -> 1280x720 box
        self::assertSame(
            "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            VideoProcessor::buildScaleFilter(1920, 1080)
        );

        // Square 1:1 (1080x1080) -> 1280x720 box (caps to 720x720)
        self::assertSame(
            "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            VideoProcessor::buildScaleFilter(1080, 1080)
        );
    }
}
