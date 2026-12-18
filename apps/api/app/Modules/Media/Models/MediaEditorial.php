<?php
declare(strict_types=1);

namespace App\Modules\Media\Models;

use Illuminate\Database\Eloquent\Model;

class MediaEditorial extends Model
{
    protected $table = 'media_editorial';
    protected $primaryKey = 'media_id';
    public $incrementing = false;
    public $timestamps = false;

    protected $fillable = [
        'media_id',
        'hidden',
        'featured',
        'feature_sequence',
        'featured_at',
        'hidden_at',
        'updated_by',
        'revision',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'hidden' => 'boolean',
            'featured' => 'boolean',
            'feature_sequence' => 'integer',
            'revision' => 'integer',
            'featured_at' => 'datetime',
            'hidden_at' => 'datetime',
            'updated_at' => 'datetime',
        ];
    }
}
