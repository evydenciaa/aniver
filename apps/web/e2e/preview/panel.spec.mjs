import {test,expect} from '@playwright/test';
test('preview: multi-file drop reports count and rejected format without upload claims',async({page})=>{
 await page.goto('/admin');
 const drop=page.getByRole('button',{name:/Arraste fotos e vídeos aqui/});
 await expect(drop).toBeVisible();
 const data=await page.evaluateHandle(()=>{const dt=new DataTransfer();dt.items.add(new File(['test'],'CAM_01.JPG',{type:'image/jpeg'}));dt.items.add(new File(['test'],'CAM_02.MOV',{type:'video/quicktime'}));dt.items.add(new File(['test'],'bad.CR3'));return dt;});
 await drop.dispatchEvent('drop',{dataTransfer:data});
 await expect(page.getByText(/2 arquivos ·/)).toBeVisible();
 await expect(page.getByText(/bad.CR3: Formato não suportado/)).toBeVisible();
 await expect(page.getByText(/Prévia local — não realiza upload/)).toBeVisible();
 await page.getByRole('button',{name:'Remover CAM_01.JPG'}).click();
 await expect(page.getByText(/1 arquivos ·/)).toBeVisible();
});
test('preview routes and controls do not imply real backend',async({page})=>{
 await page.goto('/');
 await expect(page.getByText('Prévia local · mídias demonstrativas')).toBeVisible();
 await page.goto('/tela');
 await expect(page.getByText('PRÉVIA LOCAL',{exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Boas-vindas'}).click();
 await expect(page.getByText('Os melhores momentos estão chegando.')).toBeVisible();
});
