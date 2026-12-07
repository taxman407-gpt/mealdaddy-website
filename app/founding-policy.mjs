/** Validated aggregate-only state, shared by both founding plans. */
export function foundingOfferState(value) {
 const invalid={visible:false,counter:''};
 if(value?.capacity!==2000 || typeof value.soldOut!=='boolean' || !Number.isSafeInteger(value.remaining)||value.remaining<0||value.remaining>2000) return invalid;
 if(value.soldOut) return {visible:true,counter:'',regular:true};
 return {visible:true,counter:value.capacity - value.remaining >= 500 ? `${value.remaining.toLocaleString('en-US')} Available` : ''};
}
