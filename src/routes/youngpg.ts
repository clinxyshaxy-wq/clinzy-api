import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const youngPgRouter = Router();
youngPgRouter.use(requireAuth);

const BASE_URL = 'https://youngpgmedia.com.ng/api/v1';

function getKey(): string {
  return String(process.env.YOUNGPG_API_KEY ?? '').trim();
}

const youngPgGetCache = new Map<string, { expiresAt: number; value: any }>();
const youngPgInFlight = new Map<string, Promise<any>>();
async function youngPgCachedRequest(path: string) {
 const cached=youngPgGetCache.get(path);
 if(cached&&cached.expiresAt>Date.now())return cached.value;
 const pending=youngPgInFlight.get(path);if(pending)return pending;
 const request=youngPgRequest(path).then(value=>{youngPgGetCache.set(path,{expiresAt:Date.now()+60_000,value});return value;}).finally(()=>youngPgInFlight.delete(path));
 youngPgInFlight.set(path,request);return request;
}

async function youngPgRequest(path: string, init: RequestInit = {}) {
  const key = getKey();
  if (!key) {
    const error = new Error('YOUNGPG_NOT_CONFIGURED');
    (error as any).status = 503;
    throw error;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'X-API-Key': key,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.json().catch(() => null) as any;
  if (!response.ok || body?.success === false) {
    const error = new Error(String(body?.message ?? 'YOUNGPG_UPSTREAM_ERROR'));
    (error as any).status = response.status || 502;
    throw error;
  }
  return body;
}

youngPgRouter.get('/categories', async (_req, res) => {
  try {
    const result = await youngPgCachedRequest('/categories');
    return res.json({ success: true, data: result?.data ?? [] });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return its catalogue right now.'
    });
  }
});

youngPgRouter.get('/categories/:id/subcategories', async (req, res) => {
  try {
    const id = String(req.params.id ?? '').trim();
    if (!id || id.length > 120) return res.status(400).json({ success: false, error: 'INVALID_CATEGORY_ID' });
    const result = await youngPgCachedRequest(`/categories/${encodeURIComponent(id)}/subcategories`);
    return res.json({ success: true, data: result?.data ?? [] });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return app subcategories right now.'
    });
  }
});

youngPgRouter.get('/listings', async (req, res) => {
  try {
    const params = new URLSearchParams();
    const allowed = ['category_id', 'subcategory_id', 'search', 'sort', 'direction', 'per_page', 'page'];
    for (const key of allowed) {
      const value = String(req.query[key] ?? '').trim();
      if (!value) continue;
      if (key === 'per_page') params.set(key, String(Math.min(100, Math.max(1, Number(value) || 20))));
      else if (key === 'page') params.set(key, String(Math.max(1, Number(value) || 1)));
      else params.set(key, value.slice(0, 120));
    }
    if (!params.has('per_page')) params.set('per_page', '100');
    if (!params.has('page')) params.set('page', '1');
    const result = await youngPgCachedRequest(`/listings?${params.toString()}`);
    return res.json({ success: true, data: result?.data ?? [], meta: result?.meta ?? null });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return account listings right now.'
    });
  }
});


youngPgRouter.get('/admin/catalog-diagnostics', requireAdmin, async (req, res) => {
 try {
  const categoryId=String(req.query.category_id??'').trim().slice(0,120);
  if(categoryId){
   const page=Math.min(1000,Math.max(1,Number(req.query.page)||1));
   const result=await youngPgCachedRequest('/listings?category_id='+encodeURIComponent(categoryId)+'&per_page=100&page='+page);
   const data=result?.data;
   const rows=Array.isArray(data)?data:Array.isArray(data?.data)?data.data:Array.isArray(data?.listings)?data.listings:[];
   const stockValues=rows.map((x:any)=>x?.available_stock==null||x.available_stock===''?NaN:Number(x.available_stock)).filter((x:number)=>Number.isFinite(x)&&x>=0);
   const priced=rows.filter((x:any)=>Number.isFinite(Number(x?.price_ngn))&&Number(x.price_ngn)>0);
   return res.json({success:true,checkedAt:new Date().toISOString(),categoryId,page,returned:rows.length,meta:result?.meta??null,pricedCount:priced.length,missingPriceCount:rows.length-priced.length,stockFieldPresent:rows.some((x:any)=>x?.available_stock!=null),stockKnownCount:stockValues.length,stockUnknownCount:rows.length-stockValues.length,stockTotalOnPage:stockValues.reduce((a:number,b:number)=>a+b,0),samples:rows.slice(0,12).map((x:any)=>({id:x?.id??x?.listing_id??null,title:x?.title??x?.name??x?.slug??'Untitled',price_ngn:x?.price_ngn??null,available_stock:x?.available_stock??null,fields:Object.keys(x||{}).slice(0,30)}))});
  }
  const categoryResult=await youngPgCachedRequest('/categories'),raw=categoryResult?.data;
  const categories=Array.isArray(raw)?raw:Array.isArray(raw?.data)?raw.data:Array.isArray(raw?.categories)?raw.categories:[];
  return res.json({success:true,checkedAt:new Date().toISOString(),categoryCount:categories.length,categories:categories.map((x:any)=>({id:String(x?.id??x?.category_id??''),name:String(x?.name??x?.title??x?.slug??'Unnamed category')})).filter((x:any)=>x.id)});
 }catch(e){
  const status=Number((e as any)?.status)||502;
  return res.status(status>=400&&status<=599?status:502).json({success:false,stage:req.query.category_id?'listings':'categories',categoryId:String(req.query.category_id??''),error:status===429?'SUPPLIER_RATE_LIMITED':'SUPPLIER_UNAVAILABLE',status,message:status===429?'YoungPG is rate-limiting catalogue requests. Wait before retrying.':'YoungPG supplier data could not be fetched.'});
 }
});

youngPgRouter.get('/admin/balance', requireAdmin, async (_req, res) => {
  try {
    const result = await youngPgRequest('/user/balance');
    return res.json({ success: true, data: result?.data ?? null });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG balance could not be checked.'
    });
  }
});
