<?php
declare(strict_types=1);

namespace Tests\Unit\Presentations;

use App\Modules\Presentations\Support\PresentationTextParser;
use PHPUnit\Framework\TestCase;

class PresentationTextParserTest extends TestCase
{
    public function testParsesDurationPrefixesAndDefault(): void
    {
        $r5 = PresentationTextParser::parse('5-Texto curto');
        self::assertTrue($r5['ok']);
        self::assertSame(5, $r5['duration_seconds']);
        self::assertSame('Texto curto', $r5['text']);
        self::assertTrue($r5['prefix_used']);

        $r10 = PresentationTextParser::parse('10-Texto com 10s');
        self::assertTrue($r10['ok']);
        self::assertSame(10, $r10['duration_seconds']);
        self::assertSame('Texto com 10s', $r10['text']);
        self::assertTrue($r10['prefix_used']);

        $rDef = PresentationTextParser::parse('Aviso sem prefixo');
        self::assertTrue($rDef['ok']);
        self::assertSame(30, $rDef['duration_seconds']);
        self::assertSame('Aviso sem prefixo', $rDef['text']);
        self::assertFalse($rDef['prefix_used']);

        $rMin = PresentationTextParser::parse('1-Relâmpago');
        self::assertTrue($rMin['ok']);
        self::assertSame(1, $rMin['duration_seconds']);

        $rMax = PresentationTextParser::parse('120-Aviso longo');
        self::assertTrue($rMax['ok']);
        self::assertSame(120, $rMax['duration_seconds']);
    }

    public function testRemovesOnlyLeadingPrefixAndPreservesUnicodeSpacesEmojisAndNewlines(): void
    {
        $raw = "15-Parabéns   com coração ❤️🎉\r\nLinha 2 — nota 5-estrelas 👨‍👩‍👧‍👦\nLinha 3";
        $res = PresentationTextParser::parse($raw);
        self::assertTrue($res['ok']);
        self::assertSame(15, $res['duration_seconds']);
        self::assertSame("Parabéns   com coração ❤️🎉\nLinha 2 — nota 5-estrelas 👨‍👩‍👧‍👦\nLinha 3", $res['text']);
        self::assertSame(3, $res['line_count']);
    }

    public function testRejectsEmptyInvalidDurationsInvalidUtf8AndOversized(): void
    {
        self::assertFalse(PresentationTextParser::parse('')['ok']);
        self::assertSame('empty_text', PresentationTextParser::parse("   \n\t  ")['error']);
        self::assertSame('empty_text', PresentationTextParser::parse('10-   ')['error']);
        self::assertSame('invalid_duration', PresentationTextParser::parse('0-Aviso')['error']);
        self::assertSame('invalid_duration', PresentationTextParser::parse('121-Aviso')['error']);
        self::assertSame('invalid_duration', PresentationTextParser::parse('-5-Aviso')['error']);
        self::assertSame('invalid_duration', PresentationTextParser::parse('9999999-Aviso')['error']);
        self::assertSame('invalid_utf8', PresentationTextParser::parse("Texto \xFF\xFE quebrado")['error']);

        // Exact Unicode char limits without corrupting multibyte chars
        $exact500 = str_repeat('é', 500);
        self::assertTrue(PresentationTextParser::parse($exact500, 'text_notice')['ok']);
        self::assertSame('text_too_long', PresentationTextParser::parse($exact500.'é', 'text_notice')['error']);

        $exact280 = str_repeat('🎉', 280);
        self::assertTrue(PresentationTextParser::parse($exact280, 'image_caption')['ok']);
        self::assertSame('text_too_long', PresentationTextParser::parse($exact280.'🎉', 'image_caption')['error']);

        $tooManyLines = implode("\n", array_fill(0, 13, 'Linha'));
        self::assertSame('too_many_lines', PresentationTextParser::parse($tooManyLines)['error']);
    }

    public function testAdminExplicitDurationWithoutPrefixParsing(): void
    {
        $res = PresentationTextParser::parse('20-12-2026 Grande Festa!', 'text_notice', 45, false);
        self::assertTrue($res['ok']);
        self::assertSame(45, $res['duration_seconds']);
        self::assertSame('20-12-2026 Grande Festa!', $res['text']);
        self::assertFalse($res['prefix_used']);
    }
}
