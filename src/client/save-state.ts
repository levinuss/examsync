// Server acknowledgements are barriers for a captured local sequence. An old
// acknowledgement must never clear changes made while that save was in flight.
export class SaveState {
  sequence=0;
  saved=-1;
  private requests=new Map<string,number>();
  change() {this.sequence++;}
  request(id:string) {this.requests.set(id,this.sequence);}
  acknowledge(id:string) {
    const sequence=this.requests.get(id);
    if(sequence===undefined) return false;
    this.saved=Math.max(this.saved,sequence);
    for(const [key,value] of this.requests) if(value<=sequence) this.requests.delete(key);
    return true;
  }
  disconnected() {this.requests.clear();}
  get pending() {return this.saved<this.sequence;}
}
